const { requireDatabase, transaction } = require("../../shared/db");

function normaliseLicence(value) {
  return String(value).replace(/[\s-]/g, "").toUpperCase();
}

function isAllowedEvidenceType(type) {
  return (
    type === "application/pdf" ||
    type === "image/png" ||
    type.startsWith("video/")
  );
}

function isValidEvidenceData(data, expectedSize) {
  return (
    /^[A-Za-z0-9+/]*={0,2}$/.test(data) &&
    data.length % 4 === 0 &&
    Buffer.from(data, "base64").length === expectedSize
  );
}

function canCreateAppeal(existingAppealCount) {
  return existingAppealCount === 0;
}

async function findOwnerByIdentity(mobile, licenceNumber) {
  const { rows } = await requireDatabase().query(
    `SELECT u.id, u.display_name AS name, u.mobile, dl.licence_number AS licence
       FROM users u
       JOIN driver_licences dl ON dl.owner_id = u.id
      WHERE u.mobile = $1 AND u.role='vehicle_owner'
        AND upper(replace(replace(dl.licence_number, ' ', ''), '-', '')) = $2
      LIMIT 1`,
    [mobile, normaliseLicence(licenceNumber)],
  );
  return rows[0] ?? null;
}

async function ownerIdentityExists(mobile, licenceNumber) {
  const { rows } = await requireDatabase().query(
    `SELECT EXISTS (SELECT 1 FROM users WHERE mobile=$1) AS mobile,
            EXISTS (SELECT 1 FROM driver_licences
              WHERE upper(replace(replace(licence_number, ' ', ''), '-', ''))=$2) AS licence`,
    [mobile, normaliseLicence(licenceNumber)],
  );
  return rows[0];
}

async function registerOwner(name, mobile, licenceNumber) {
  const normalizedLicence = normaliseLicence(licenceNumber);
  return transaction(async (client) => {
    const existing = await client.query(
      `SELECT EXISTS (SELECT 1 FROM users WHERE mobile=$1) AS mobile,
              EXISTS (SELECT 1 FROM driver_licences
                WHERE upper(replace(replace(licence_number, ' ', ''), '-', ''))=$2) AS licence`,
      [mobile, normalizedLicence],
    );
    if (existing.rows[0].mobile || existing.rows[0].licence)
      return { error: "OWNER_EXISTS" };
    const { rows } = await client.query(
      `INSERT INTO users (mobile,role,display_name)
       VALUES ($1,'vehicle_owner',$2)
       RETURNING id,mobile,display_name AS name,role`,
      [mobile, name],
    );
    await client.query(
      "INSERT INTO driver_licences (owner_id,licence_number) VALUES ($1,$2)",
      [rows[0].id, normalizedLicence],
    );
    return { user: rows[0] };
  });
}

async function ownerDashboard(ownerId) {
  const pool = requireDatabase();
  const [vehicles, challans, unread] = await Promise.all([
    pool.query(
      `SELECT v.id, v.registration_number AS registration, v.make, COALESCE(v.model, 'Vehicle') AS type, 'active' AS status FROM owner_vehicles ov JOIN vehicles v ON v.id=ov.vehicle_id WHERE ov.owner_id=$1 ORDER BY v.registration_number`,
      [ownerId],
    ),
    pool.query(
      `SELECT c.id, c.vehicle_id AS "vehicleId", c.challan_number AS number, c.issued_at AS "issuedAt",
              COALESCE(c.location,a.name,'Location unavailable') AS location,
              c.total_amount::text AS total, c.payment_status AS "paymentStatus",
              COALESCE((SELECT json_agg(json_build_object('type',COALESCE(vt.name,'Violation type unavailable'),
                'amount',cv.fine_snapshot::text) ORDER BY cv.created_at)
                FROM challan_violations cv LEFT JOIN violation_types vt ON vt.id=cv.violation_type_id
                WHERE cv.challan_id=c.id),'[]'::json) AS violations
         FROM challans c JOIN owner_vehicles ov ON ov.vehicle_id=c.vehicle_id
         LEFT JOIN areas a ON a.id=c.area_id
        WHERE ov.owner_id=$1
          AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')
        ORDER BY c.issued_at DESC`,
      [ownerId],
    ),
    pool.query(
      "SELECT count(*)::int AS count FROM notifications WHERE owner_id=$1 AND read_at IS NULL",
      [ownerId],
    ),
  ]);
  const outstanding = challans.rows
    .filter((item) => item.paymentStatus !== "paid")
    .reduce((sum, item) => sum + Number(item.total), 0);
  return {
    vehicles: vehicles.rows,
    selectedVehicleId: null,
    metrics: [
      { label: "Linked vehicles", value: String(vehicles.rowCount) },
      {
        label: "Outstanding fines",
        value: `₹${outstanding.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`,
      },
      { label: "Unread notifications", value: String(unread.rows[0].count) },
    ],
    recentChallans: challans.rows.slice(0, 3),
    challans: challans.rows,
  };
}

async function listChallans(ownerId, paymentStatus) {
  const challans = (await ownerDashboard(ownerId)).challans;
  return filterChallansByPaymentStatus(challans, paymentStatus);
}

function filterChallansByPaymentStatus(challans, paymentStatus) {
  if (paymentStatus === "pending")
    return challans.filter((challan) => challan.paymentStatus !== "paid");
  return paymentStatus
    ? challans.filter((challan) => challan.paymentStatus === paymentStatus)
    : challans;
}

async function listAppeals(ownerId) {
  const { rows } = await requireDatabase().query(
    `SELECT a.id, a.challan_id AS "challanId", c.challan_number AS "challanNumber", a.appeal_reference AS reference, a.reason, a.status, a.submitted_at AS "submittedAt",
       COALESCE((SELECT json_agg(json_build_object('status', h.status, 'note', h.note, 'at', h.created_at) ORDER BY h.created_at) FROM appeal_status_history h WHERE h.appeal_id=a.id), '[]'::json) AS history
       FROM appeals a JOIN challans c ON c.id=a.challan_id
      WHERE a.owner_id=$1 ORDER BY a.submitted_at DESC`,
    [ownerId],
  );
  return rows;
}

async function createAppeal(ownerId, { challanId, reason, evidence = [] }) {
  return transaction(async (client) => {
    const challan = await client.query(
      `SELECT c.id, c.challan_number AS "challanNumber"
         FROM challans c JOIN owner_vehicles ov ON ov.vehicle_id=c.vehicle_id
        WHERE c.id=$1 AND ov.owner_id=$2 FOR SHARE`,
      [challanId, ownerId],
    );
    if (!challan.rowCount) return { error: "CHALLAN_NOT_FOUND" };
    const existing = await client.query(
      "SELECT id FROM appeals WHERE challan_id=$1",
      [challanId],
    );
    if (!canCreateAppeal(existing.rowCount)) return { error: "APPEAL_EXISTS" };
    const inserted = await client.query(
      "INSERT INTO appeals (appeal_reference, owner_id, challan_id, reason, status) VALUES ('APL-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad((SELECT (count(*) + 1)::text FROM appeals), 6, '0'), $1, $2, $3, 'submitted') RETURNING id, challan_id AS \"challanId\", appeal_reference AS reference, reason, status, submitted_at AS \"submittedAt\"",
      [ownerId, challanId, reason],
    );
    const appeal = {
      ...inserted.rows[0],
      challanNumber: challan.rows[0].challanNumber,
    };
    for (const file of evidence) {
      const stored = await client.query(
        `INSERT INTO evidence_files (file_name,mime_type,storage_key,content,byte_size)
         VALUES ($1,$2,'appeals/' || gen_random_uuid()::text,decode($3,'base64'),$4)
         RETURNING id`,
        [file.name, file.type, file.data, file.size],
      );
      await client.query(
        "INSERT INTO appeal_evidence (appeal_id,evidence_file_id) VALUES ($1,$2)",
        [appeal.id, stored.rows[0].id],
      );
    }
    await client.query(
      "INSERT INTO appeal_status_history (appeal_id, status, note) VALUES ($1, 'submitted', 'Appeal received')",
      [appeal.id],
    );
    await client.query(
      "INSERT INTO notifications (owner_id,title,message,type,reference) VALUES ($1,'Appeal submitted',$2,'appeal',$3)",
      [
        ownerId,
        `Your appeal ${appeal.reference} has been submitted.`,
        appeal.reference,
      ],
    );
    return {
      appeal: {
        ...appeal,
        history: [
          {
            status: "submitted",
            note: "Appeal received",
            at: appeal.submittedAt,
          },
        ],
      },
    };
  });
}

async function listManagerAppeals(managerId) {
  const { rows } = await requireDatabase().query(
    `SELECT ap.id, ap.appeal_reference AS reference, ap.reason, ap.status, ap.submitted_at AS "submittedAt", ap.challan_id AS "challanId",
            COALESCE((SELECT json_agg(json_build_object('id',e.id,'name',e.file_name,'type',e.mime_type,'size',e.byte_size) ORDER BY e.created_at)
              FROM appeal_evidence ae JOIN evidence_files e ON e.id=ae.evidence_file_id
             WHERE ae.appeal_id=ap.id),'[]'::json) AS evidence
       FROM appeals ap JOIN challans c ON c.id=ap.challan_id JOIN area_manager_assignments ama ON ama.area_id=c.area_id AND ama.active_from <= CURRENT_DATE
      WHERE ama.manager_id=$1 ORDER BY ap.submitted_at DESC`,
    [managerId],
  );
  return rows;
}

async function getManagerAppealEvidence(managerId, appealId, evidenceId) {
  const { rows } = await requireDatabase().query(
    `SELECT e.id,e.file_name AS name,e.mime_type AS type,e.content,e.byte_size AS size
       FROM evidence_files e JOIN appeal_evidence ae ON ae.evidence_file_id=e.id
       JOIN appeals ap ON ap.id=ae.appeal_id JOIN challans c ON c.id=ap.challan_id
       JOIN area_manager_assignments ama ON ama.area_id=c.area_id AND ama.active_from <= CURRENT_DATE
      WHERE ama.manager_id=$1 AND ap.id=$2 AND e.id=$3`,
    [managerId, appealId, evidenceId],
  );
  return rows[0] ?? null;
}

async function ownerProfile(ownerId) {
  const { rows } = await requireDatabase().query(
    `SELECT users.display_name AS name, users.mobile,
            licence.licence_number AS "licenceNumber"
       FROM users
       LEFT JOIN LATERAL (
         SELECT licence_number FROM driver_licences WHERE owner_id=users.id
         ORDER BY created_at DESC LIMIT 1
       ) licence ON true WHERE users.id=$1 AND users.role='vehicle_owner'`,
    [ownerId],
  );
  return rows[0] ?? null;
}

async function getChallan(ownerId, challanId) {
  const { rows } = await requireDatabase().query(
    `SELECT c.id,c.vehicle_id AS "vehicleId",c.challan_number AS number,
            c.issued_at AS "issuedAt",COALESCE(c.location,a.name) AS location,
            officer.display_name AS officer,c.total_amount::text AS total,
            c.payment_status AS "paymentStatus",
            COALESCE((SELECT json_agg(json_build_object('type',v.name,'amount',cv.fine_snapshot::text))
              FROM challan_violations cv LEFT JOIN violation_types v ON v.id=cv.violation_type_id
              WHERE cv.challan_id=c.id),'[]'::json) AS violations,
            COALESCE((SELECT json_agg(json_build_object('id',e.id,'name',e.file_name,'type',e.mime_type,'capturedAt',e.created_at))
              FROM evidence_files e WHERE e.challan_id=c.id),'[]'::json) AS evidence
       FROM challans c JOIN owner_vehicles ov ON ov.vehicle_id=c.vehicle_id
       LEFT JOIN areas a ON a.id=c.area_id LEFT JOIN users officer ON officer.id=c.officer_id
      WHERE ov.owner_id=$1 AND c.id=$2
        AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')`,
    [ownerId, challanId],
  );
  return rows[0] ?? null;
}

async function listVehicleHistory(ownerId, vehicleId) {
  const owned = await requireDatabase().query(
    "SELECT 1 FROM owner_vehicles WHERE owner_id=$1 AND vehicle_id=$2",
    [ownerId, vehicleId],
  );
  if (!owned.rowCount) return null;
  const { rows } = await requireDatabase().query(
    `SELECT c.id,c.vehicle_id AS "vehicleId",c.challan_number AS number,c.issued_at AS "issuedAt",
            COALESCE(c.location,a.name) AS location,c.total_amount::text AS total,c.payment_status AS "paymentStatus"
       FROM challans c LEFT JOIN areas a ON a.id=c.area_id WHERE c.vehicle_id=$1
        AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')
       ORDER BY c.issued_at DESC`,
    [vehicleId],
  );
  return rows;
}

async function startPayment(ownerId, challanId) {
  return transaction(async (client) => {
    const challanResult = await client.query(
      `SELECT c.id,c.total_amount AS amount,c.payment_status AS status
       FROM challans c JOIN owner_vehicles ov ON ov.vehicle_id=c.vehicle_id
       WHERE ov.owner_id=$1 AND c.id=$2
         AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')
       FOR UPDATE OF c`,
      [ownerId, challanId],
    );
    const challan = challanResult.rows[0];
    if (!challan) return { error: "CHALLAN_NOT_FOUND" };
    if (challan.status === "paid") return { error: "CHALLAN_ALREADY_PAID" };
    const existing = await client.query(
      `SELECT id,challan_id AS "challanId",provider_reference AS reference,amount::text,status,created_at AS "createdAt"
       FROM payments WHERE challan_id=$1 AND status IN ('pending','awaiting_confirmation')
       ORDER BY created_at DESC LIMIT 1`,
      [challanId],
    );
    if (existing.rowCount) return { payment: existing.rows[0], reused: true };
    const { rows } = await client.query(
      `INSERT INTO payments (challan_id,provider_reference,amount,status)
       VALUES ($1,'PAY-' || to_char(CURRENT_DATE,'YYYY') || '-' || replace(gen_random_uuid()::text,'-',''),$2,'awaiting_confirmation')
       RETURNING id,challan_id AS "challanId",provider_reference AS reference,amount::text,status,created_at AS "createdAt"`,
      [challanId, challan.amount],
    );
    await client.query(
      "UPDATE challans SET payment_status='awaiting_confirmation',updated_at=now() WHERE id=$1",
      [challanId],
    );
    return { payment: rows[0], reused: false };
  });
}

async function completeSimulatedPayment(ownerId, challanId) {
  return transaction(async (client) => {
    const challanResult = await client.query(
      `SELECT c.id,c.challan_number AS number,c.total_amount AS amount,c.payment_status AS status
         FROM challans c JOIN owner_vehicles ov ON ov.vehicle_id=c.vehicle_id
        WHERE ov.owner_id=$1 AND c.id=$2
          AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')
        FOR UPDATE OF c`,
      [ownerId, challanId],
    );
    const challan = challanResult.rows[0];
    if (!challan) return { error: "CHALLAN_NOT_FOUND" };
    if (challan.status === "paid") return { error: "CHALLAN_ALREADY_PAID" };

    const pending = await client.query(
      `SELECT id FROM payments WHERE challan_id=$1 AND status IN ('pending','awaiting_confirmation')
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [challanId],
    );
    const { rows } = pending.rowCount
      ? await client.query(
          `UPDATE payments SET status='successful',updated_at=NOW() WHERE id=$1
            RETURNING id,challan_id AS "challanId",provider_reference AS reference,
              amount::text,status,created_at AS "createdAt",updated_at AS "paidAt"`,
          [pending.rows[0].id],
        )
      : await client.query(
          `INSERT INTO payments (challan_id,provider_reference,amount,status)
            VALUES ($1,'SIM-' || to_char(CURRENT_DATE,'YYYY') || '-' || replace(gen_random_uuid()::text,'-',''),$2,'successful')
            RETURNING id,challan_id AS "challanId",provider_reference AS reference,
              amount::text,status,created_at AS "createdAt",updated_at AS "paidAt"`,
          [challanId, challan.amount],
        );
    const payment = rows[0];
    await client.query(
      `INSERT INTO payment_events (payment_id,provider_event_id,status)
       VALUES ($1,'SIM-' || gen_random_uuid()::text,'successful')`,
      [payment.id],
    );
    await client.query(
      "UPDATE challans SET payment_status='paid',updated_at=NOW() WHERE id=$1",
      [challanId],
    );
    await client.query(
      `INSERT INTO notifications (owner_id,title,message,type,reference)
       VALUES ($1,'Demo payment recorded',$2,'payment',$3)`,
      [
        ownerId,
        `Demo payment for challan ${challan.number} was recorded.`,
        payment.reference,
      ],
    );
    return { ...payment, challanNumber: challan.number };
  });
}

async function listPayments(ownerId) {
  const { rows } = await requireDatabase().query(
    `SELECT p.id,p.challan_id AS "challanId",c.challan_number AS "challanNumber",
            p.provider_reference AS reference,p.amount::text,p.status,
            p.created_at AS "createdAt",
            CASE WHEN p.status='successful' THEN p.updated_at ELSE NULL END AS "paidAt"
       FROM payments p JOIN challans c ON c.id=p.challan_id
       JOIN owner_vehicles ov ON ov.vehicle_id=c.vehicle_id
      WHERE ov.owner_id=$1 ORDER BY p.created_at DESC`,
    [ownerId],
  );
  return rows;
}

async function getPayment(ownerId, paymentId) {
  const payments = await listPayments(ownerId);
  return payments.find((item) => item.id === paymentId) ?? null;
}

async function applyPaymentCallback(input) {
  return transaction(async (client) => {
    const paymentResult = await client.query(
      `SELECT p.id,p.challan_id AS "challanId",p.provider_reference AS reference,
              p.amount::text,p.status,o.id AS "ownerId"
       FROM payments p JOIN challans c ON c.id=p.challan_id
       JOIN owner_vehicles ov ON ov.vehicle_id=c.vehicle_id JOIN users o ON o.id=ov.owner_id
       WHERE p.id=$1 FOR UPDATE OF p`,
      [input.paymentId],
    );
    if (!paymentResult.rowCount) return { error: "PAYMENT_NOT_FOUND" };
    const payment = paymentResult.rows[0];
    const event = await client.query(
      `INSERT INTO payment_events (payment_id,provider_event_id,status) VALUES ($1,$2,$3)
       ON CONFLICT (provider_event_id) DO NOTHING RETURNING id`,
      [payment.id, input.eventId, input.status],
    );
    if (!event.rowCount) return { payment, duplicate: true };
    if (payment.status === "successful") return { payment, ignored: true };
    await client.query(
      "UPDATE payments SET status=$2,updated_at=now() WHERE id=$1",
      [payment.id, input.status],
    );
    const challanStatus =
      input.status === "successful"
        ? "paid"
        : input.status === "failed"
          ? "unpaid"
          : input.status;
    await client.query(
      "UPDATE challans SET payment_status=$2,updated_at=now() WHERE id=$1",
      [payment.challanId, challanStatus],
    );
    if (input.status === "successful")
      await client.query(
        `INSERT INTO notifications (owner_id,title,message,type,reference)
         VALUES ($1,'Payment received',$2,'payment',$3)`,
        [
          payment.ownerId,
          `Payment ${payment.reference} was recorded successfully.`,
          payment.reference,
        ],
      );
    return { payment: { ...payment, status: input.status }, duplicate: false };
  });
}

async function listNotifications(ownerId) {
  const { rows } = await requireDatabase().query(
    `SELECT notification.id,notification.title,notification.message,notification.type,notification.reference,
            CASE notification.type WHEN 'payment' THEN '/owner/payments' WHEN 'appeal' THEN '/owner/appeals' ELSE '/owner/notifications' END AS target,
            notification.read_at IS NOT NULL AS read,notification.created_at AS "createdAt",
            COALESCE(delivery.status,'queued') AS "deliveryStatus"
       FROM notifications notification
       LEFT JOIN LATERAL (
         SELECT status FROM notification_deliveries
         WHERE notification_id=notification.id ORDER BY created_at DESC LIMIT 1
       ) delivery ON true
      WHERE notification.owner_id=$1 ORDER BY notification.created_at DESC`,
    [ownerId],
  );
  return rows;
}

async function markNotificationRead(ownerId, notificationId) {
  const { rows } = await requireDatabase().query(
    `UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE id=$1 AND owner_id=$2
     RETURNING id,title,message,type,reference,true AS read,created_at AS "createdAt"`,
    [notificationId, ownerId],
  );
  return rows[0] ?? null;
}

async function markAllNotificationsRead(ownerId) {
  const result = await requireDatabase().query(
    "UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE owner_id=$1 AND read_at IS NULL",
    [ownerId],
  );
  return { markedRead: true, count: result.rowCount };
}

async function updateManagerAppeal(managerId, appealId, { status, note }) {
  return transaction(async (client) => {
    const scoped = await client.query(
      `SELECT ap.id, ap.owner_id AS "ownerId", ap.appeal_reference AS reference, ap.status FROM appeals ap JOIN challans c ON c.id=ap.challan_id JOIN area_manager_assignments ama ON ama.area_id=c.area_id AND ama.active_from <= CURRENT_DATE WHERE ap.id=$1 AND ama.manager_id=$2 FOR UPDATE`,
      [appealId, managerId],
    );
    if (!scoped.rowCount) return null;
    const appeal = scoped.rows[0];
    if (appeal.status === status)
      return { appeal: { ...appeal, status }, duplicate: true };
    await client.query(
      "UPDATE appeals SET status=$2, updated_at=now() WHERE id=$1",
      [appealId, status],
    );
    await client.query(
      "INSERT INTO appeal_status_history (appeal_id,status,note) VALUES ($1,$2,$3)",
      [appealId, status, note],
    );
    await client.query(
      "INSERT INTO notifications (owner_id,title,message,type,reference) VALUES ($1,'Appeal status updated',$2,'appeal',$3)",
      [
        appeal.ownerId,
        `Appeal ${appeal.reference} is now ${status.replace(/_/g, " ")}.`,
        appeal.reference,
      ],
    );
    return { appeal: { ...appeal, status }, duplicate: false };
  });
}

module.exports = {
  findOwnerByIdentity,
  ownerIdentityExists,
  registerOwner,
  isAllowedEvidenceType,
  isValidEvidenceData,
  canCreateAppeal,
  ownerDashboard,
  listChallans,
  filterChallansByPaymentStatus,
  ownerProfile,
  getChallan,
  listVehicleHistory,
  startPayment,
  completeSimulatedPayment,
  listPayments,
  getPayment,
  applyPaymentCallback,
  listAppeals,
  createAppeal,
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  listManagerAppeals,
  getManagerAppealEvidence,
  updateManagerAppeal,
};
