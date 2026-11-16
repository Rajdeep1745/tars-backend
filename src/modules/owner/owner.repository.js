const { pool, transaction, isDatabaseConfigured } = require("../../shared/db");

function normaliseLicence(value) {
  return String(value).replace(/\s/g, "").toUpperCase();
}

async function findOwnerByIdentity(mobile, licenceNumber) {
  if (!pool) return null;
  const { rows } = await pool.query(
    `SELECT o.id, u.display_name AS name, o.mobile, dl.licence_number AS licence
       FROM owners o
       JOIN users u ON u.id = o.user_id AND u.is_active
       JOIN driver_licences dl ON dl.owner_id = o.id
      WHERE o.mobile = $1
        AND upper(replace(dl.licence_number, ' ', '')) = $2
      LIMIT 1`,
    [mobile, normaliseLicence(licenceNumber)],
  );
  return rows[0] ?? null;
}

async function ownerDashboard(ownerId) {
  const [vehicles, challans, unread] = await Promise.all([
    pool.query(
      `SELECT v.id, v.registration_number AS registration, v.make, COALESCE(v.model, 'Vehicle') AS type, 'active' AS status FROM owner_vehicles ov JOIN vehicles v ON v.id=ov.vehicle_id WHERE ov.owner_id=$1 ORDER BY v.registration_number`,
      [ownerId],
    ),
    pool.query(
      `SELECT c.id, c.vehicle_id AS "vehicleId", c.challan_number AS number, c.issued_at AS "issuedAt", 'Bengaluru' AS location, c.total_amount::text AS total, c.payment_status AS "paymentStatus", '[]'::json AS violations FROM challans c JOIN owner_vehicles ov ON ov.vehicle_id=c.vehicle_id WHERE ov.owner_id=$1 ORDER BY c.issued_at DESC`,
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

async function listChallans(ownerId) {
  return (await ownerDashboard(ownerId)).challans;
}

async function listAppeals(ownerId) {
  const { rows } = await pool.query(
    `SELECT a.id, a.challan_id AS "challanId", a.appeal_reference AS reference, a.reason, a.status, a.submitted_at AS "submittedAt",
       COALESCE((SELECT json_agg(json_build_object('status', h.status, 'note', h.note, 'at', h.created_at) ORDER BY h.created_at) FROM appeal_status_history h WHERE h.appeal_id=a.id), '[]'::json) AS history
       FROM appeals a WHERE a.owner_id=$1 ORDER BY a.submitted_at DESC`,
    [ownerId],
  );
  return rows;
}

async function createAppeal(ownerId, { challanId, reason }) {
  return transaction(async (client) => {
    const challan = await client.query(
      "SELECT c.id FROM challans c JOIN owner_vehicles ov ON ov.vehicle_id=c.vehicle_id WHERE c.id=$1 AND ov.owner_id=$2 FOR SHARE",
      [challanId, ownerId],
    );
    if (!challan.rowCount) return { error: "CHALLAN_NOT_FOUND" };
    const existing = await client.query(
      "SELECT id FROM appeals WHERE challan_id=$1 AND status NOT IN ('withdrawn','resolved','approved','rejected')",
      [challanId],
    );
    if (existing.rowCount) return { error: "APPEAL_EXISTS" };
    const inserted = await client.query(
      "INSERT INTO appeals (appeal_reference, owner_id, challan_id, reason, status) VALUES ('APL-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad((SELECT (count(*) + 1)::text FROM appeals), 6, '0'), $1, $2, $3, 'submitted') RETURNING id, challan_id AS \"challanId\", appeal_reference AS reference, reason, status, submitted_at AS \"submittedAt\"",
      [ownerId, challanId, reason],
    );
    const appeal = inserted.rows[0];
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
  const { rows } = await pool.query(
    `SELECT ap.id, ap.appeal_reference AS reference, ap.reason, ap.status, ap.submitted_at AS "submittedAt", ap.challan_id AS "challanId"
       FROM appeals ap JOIN challans c ON c.id=ap.challan_id JOIN area_manager_assignments ama ON ama.area_id=c.area_id AND ama.active_to IS NULL
      WHERE ama.manager_id=$1 ORDER BY ap.submitted_at DESC`,
    [managerId],
  );
  return rows;
}

async function updateManagerAppeal(managerId, appealId, { status, note }) {
  return transaction(async (client) => {
    const scoped = await client.query(
      `SELECT ap.id, ap.owner_id AS "ownerId", ap.appeal_reference AS reference, ap.status FROM appeals ap JOIN challans c ON c.id=ap.challan_id JOIN area_manager_assignments ama ON ama.area_id=c.area_id AND ama.active_to IS NULL WHERE ap.id=$1 AND ama.manager_id=$2 FOR UPDATE`,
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
  isDatabaseConfigured,
  findOwnerByIdentity,
  ownerDashboard,
  listChallans,
  listAppeals,
  createAppeal,
  listManagerAppeals,
  updateManagerAppeal,
};
