const { requireDatabase, transaction } = require("../../shared/db");

const MAX_EVIDENCE_FILES = 5;
const MAX_EVIDENCE_BYTES = 15 * 1024 * 1024;
const allowedEvidenceTypes = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
]);

function normaliseRegistration(value) {
  return String(value ?? "")
    .replace(/[\s-]/g, "")
    .toUpperCase();
}

function isAllowedEvidence(file) {
  return (
    file &&
    typeof file.name === "string" &&
    file.name.length > 0 &&
    allowedEvidenceTypes.has(file.type) &&
    Number.isInteger(file.size) &&
    file.size > 0 &&
    file.size <= MAX_EVIDENCE_BYTES &&
    typeof file.data === "string" &&
    /^[A-Za-z0-9+/]*={0,2}$/.test(file.data) &&
    file.data.length % 4 === 0 &&
    Buffer.from(file.data, "base64").length === file.size
  );
}

async function findScope(officerId, client = requireDatabase()) {
  const { rows } = await client.query(
    `SELECT u.id AS "officerId",u.display_name AS "officerName",a.id AS "areaId",a.name AS area
       FROM users u JOIN officer_area_assignments oa ON oa.officer_id=u.id AND oa.active_from <= CURRENT_DATE
       JOIN areas a ON a.id=oa.area_id AND a.is_active
      WHERE u.id=$1 AND u.role='police_officer' AND u.officer_enabled LIMIT 1`,
    [officerId],
  );
  return rows[0] ?? null;
}

async function getVehicleByRegistration(officerId, registration) {
  const scope = await findScope(officerId);
  if (!scope) return null;
  const { rows } = await requireDatabase().query(
    `SELECT v.id,v.registration_number AS registration,v.make,COALESCE(v.model,'Vehicle') AS model,
            owner.id AS "ownerId",owner.display_name AS "ownerName",owner.mobile AS "ownerMobile",
            COALESCE((SELECT count(*) FROM challans c WHERE c.vehicle_id=v.id AND c.payment_status <> 'paid'
              AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')),0)::int AS "pendingChallans"
       FROM vehicles v
       LEFT JOIN users owner ON owner.id=v.owner_id
      WHERE upper(replace(replace(v.registration_number,' ',''),'-',''))=$1 LIMIT 1`,
    [normaliseRegistration(registration)],
  );
  const vehicle = rows[0];
  if (!vehicle) return null;
  const uploads = await requireDatabase().query(
    `SELECT d.id,d.document_type AS type,d.custom_name AS label,
            d.document_number AS number,d.valid_until AS "validUntil",
            d.file_name AS "fileName",dv.note AS "verificationNote",
            CASE WHEN dv.outcome IN ('issue_found','not_available') THEN dv.outcome
                 WHEN d.valid_until < CURRENT_DATE THEN 'expired'
                 ELSE 'available' END AS status
       FROM owner_document_uploads d
       LEFT JOIN document_verifications dv ON dv.document_id=d.id
      WHERE d.vehicle_id=$1 OR (d.document_type='driving_licence' AND d.owner_id=$2)
      ORDER BY CASE WHEN d.document_type='driving_licence' THEN 0 ELSE 1 END,
               d.document_type,d.custom_name`,
    [vehicle.id, vehicle.ownerId],
  );
  return {
    ...vehicle,
    documents: uploads.rows,
  };
}

async function getVehicleDocumentFile(officerId, vehicleId, documentId) {
  if (!(await findScope(officerId))) return null;
  const { rows } = await requireDatabase().query(
    `SELECT d.file_name AS name,d.mime_type AS type,d.content
       FROM owner_document_uploads d
      WHERE d.id=$2 AND (d.vehicle_id=$1 OR
        (d.document_type='driving_licence' AND EXISTS (
          SELECT 1 FROM vehicles ov WHERE ov.id=$1 AND ov.owner_id=d.owner_id
        )))`,
    [vehicleId, documentId],
  );
  return rows[0] ?? null;
}

async function verifyDocuments(officerId, vehicleId, verifications) {
  return transaction(async (client) => {
    const scope = await findScope(officerId, client);
    if (!scope) return null;
    const vehicle = await client.query(
      "SELECT id FROM vehicles WHERE id=$1 FOR SHARE",
      [vehicleId],
    );
    if (!vehicle.rowCount) return { error: "VEHICLE_NOT_FOUND" };
    const documentIds = verifications.map((item) => item.documentId);
    const available = await client.query(
      `SELECT d.id FROM owner_document_uploads d
        WHERE d.id=ANY($1::uuid[]) AND (d.vehicle_id=$2 OR
          (d.document_type='driving_licence' AND EXISTS (
            SELECT 1 FROM vehicles ov
             WHERE ov.owner_id=d.owner_id AND ov.id=$2)))`,
      [documentIds, vehicleId],
    );
    if (available.rowCount !== documentIds.length)
      return { error: "DOCUMENT_NOT_FOUND" };
    for (const verification of verifications) {
      await client.query(
        `INSERT INTO document_verifications (document_id,officer_id,outcome,note)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (document_id) DO UPDATE SET
           officer_id=EXCLUDED.officer_id,outcome=EXCLUDED.outcome,
           note=EXCLUDED.note,verified_at=NOW()`,
        [
          verification.documentId,
          officerId,
          verification.outcome,
          verification.note || null,
        ],
      );
    }
    await audit(
      client,
      officerId,
      "VEHICLE_DOCUMENTS_VERIFIED",
      "vehicle",
      vehicleId,
      { areaId: scope.areaId, count: verifications.length },
    );
    return {
      verified: true,
      count: verifications.length,
      verifiedAt: new Date().toISOString(),
    };
  });
}

async function listViolationTypes() {
  await requireDatabase().query("SELECT apply_due_fine_changes()");
  const { rows } = await requireDatabase().query(
    `SELECT v.id,v.code,v.name,v.description,v.fine_amount::text AS amount
       FROM violation_types v
      WHERE v.is_active AND v.fine_effective_from <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
      ORDER BY v.name`,
  );
  return rows;
}

async function createChallan(officerId, input) {
  return transaction(async (client) => {
    await client.query("SELECT apply_due_fine_changes()");
    const scope = await findScope(officerId, client);
    if (!scope) return null;
    const vehicle = await client.query(
      "SELECT id,registration_number AS registration FROM vehicles WHERE id=$1 FOR SHARE",
      [input.vehicleId],
    );
    if (!vehicle.rowCount) return { error: "VEHICLE_NOT_FOUND" };
    const rules = await client.query(
      `SELECT v.id,v.name,v.fine_amount AS amount
         FROM violation_types v
        WHERE v.id = ANY($1::uuid[]) AND v.is_active
          AND v.fine_effective_from <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date`,
      [input.violationIds],
    );
    if (rules.rowCount !== input.violationIds.length)
      return { error: "VIOLATION_RULE_UNAVAILABLE" };
    const total = rules.rows.reduce(
      (sum, item) => sum + Number(item.amount),
      0,
    );
    const inserted = await client.query(
      `INSERT INTO challans (challan_number,vehicle_id,officer_id,area_id,location,total_amount,payment_status)
       VALUES ('CHL-' || to_char(CURRENT_DATE,'YYYY') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)), $1,$2,$3,$4,$5,'unpaid')
       RETURNING id,challan_number AS number,issued_at AS "issuedAt",location,total_amount::text AS total,payment_status AS "paymentStatus"`,
      [input.vehicleId, officerId, scope.areaId, input.location, total],
    );
    const challan = inserted.rows[0];
    for (const rule of rules.rows)
      await client.query(
        "INSERT INTO challan_violations (challan_id,violation_type_id,fine_snapshot) VALUES ($1,$2,$3)",
        [challan.id, rule.id, rule.amount],
      );
    for (const file of input.evidence ?? [])
      await client.query(
        `INSERT INTO evidence_files (challan_id,file_name,mime_type,storage_key,content,byte_size)
       VALUES ($1,$2,$3,'challans/' || gen_random_uuid()::text,decode($4,'base64'),$5)`,
        [challan.id, file.name, file.type, file.data, file.size],
      );
    const owner = await client.query(
      "SELECT owner.id FROM vehicles ov JOIN users owner ON owner.id=ov.owner_id WHERE ov.id=$1 LIMIT 1",
      [input.vehicleId],
    );
    if (owner.rowCount)
      await client.query(
        "INSERT INTO notifications (owner_id,title,message,type,reference) VALUES ($1,'New e-challan issued',$2,'challan',$3)",
        [
          owner.rows[0].id,
          `An e-challan ${challan.number} has been issued for ${vehicle.rows[0].registration}.`,
          challan.number,
        ],
      );
    await audit(client, officerId, "E_CHALLAN_ISSUED", "challan", challan.id, {
      areaId: scope.areaId,
      vehicleId: input.vehicleId,
      violationIds: input.violationIds,
      evidenceCount: (input.evidence ?? []).length,
      observations: input.observations || null,
    });
    return {
      ...challan,
      vehicle: vehicle.rows[0],
      violations: rules.rows.map(({ id, name, amount }) => ({
        id,
        name,
        amount: String(amount),
      })),
    };
  });
}

async function listIssuedChallans(officerId, query = "") {
  const scope = await findScope(officerId);
  if (!scope) return null;
  const { rows } = await requireDatabase().query(
    `SELECT c.id,c.challan_number AS number,c.issued_at AS "issuedAt",c.location,c.total_amount::text AS total,c.payment_status AS "paymentStatus",
            v.registration_number AS registration,COALESCE(json_agg(vt.name) FILTER (WHERE vt.name IS NOT NULL),'[]'::json) AS violations
       FROM challans c JOIN vehicles v ON v.id=c.vehicle_id LEFT JOIN challan_violations cv ON cv.challan_id=c.id LEFT JOIN violation_types vt ON vt.id=cv.violation_type_id
      WHERE c.officer_id=$1 AND ($2='' OR lower(c.challan_number || ' ' || v.registration_number) LIKE '%' || lower($2) || '%')
      GROUP BY c.id,v.registration_number ORDER BY c.issued_at DESC`,
    [officerId, query],
  );
  return rows;
}

async function vehicleHistory(
  officerId,
  vehicleId,
  client = requireDatabase(),
) {
  if (!(await findScope(officerId, client))) return null;
  const vehicle = await client.query("SELECT id FROM vehicles WHERE id=$1", [
    vehicleId,
  ]);
  if (!vehicle.rowCount) return { error: "VEHICLE_NOT_FOUND" };
  const { rows } = await client.query(
    `SELECT cv.id,c.challan_number AS number,COALESCE(vt.code,'Unavailable') AS code,COALESCE(vt.name,'Violation record') AS name,COALESCE(vt.description,'') AS description,
            c.issued_at AS "issuedAt",c.location,c.payment_status AS "paymentStatus",
            cv.fine_snapshot::text AS amount
       FROM challans c JOIN challan_violations cv ON cv.challan_id=c.id
       LEFT JOIN violation_types vt ON vt.id=cv.violation_type_id
      WHERE c.vehicle_id=$1 ORDER BY c.issued_at DESC,c.id,cv.id`,
    [vehicleId],
  );
  return rows;
}

async function vehicleUnpaidChallans(officerId, vehicleId) {
  if (!(await findScope(officerId))) return null;
  const vehicle = await requireDatabase().query(
    "SELECT id FROM vehicles WHERE id=$1",
    [vehicleId],
  );
  if (!vehicle.rowCount) return { error: "VEHICLE_NOT_FOUND" };
  const { rows } = await requireDatabase().query(
    `SELECT c.id,c.challan_number AS number,c.issued_at AS "issuedAt",c.location,
            c.total_amount::text AS total,c.payment_status AS "paymentStatus",
            COALESCE(json_agg(COALESCE(vt.name,'Violation type unavailable'))
              FILTER (WHERE cv.id IS NOT NULL),'[]'::json) AS violations
       FROM challans c LEFT JOIN challan_violations cv ON cv.challan_id=c.id
       LEFT JOIN violation_types vt ON vt.id=cv.violation_type_id
      WHERE c.vehicle_id=$1 AND c.payment_status <> 'paid'
        AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')
      GROUP BY c.id ORDER BY c.issued_at DESC`,
    [vehicleId],
  );
  return rows;
}

async function overview(officerId) {
  const scope = await findScope(officerId);
  if (!scope) return null;
  const { rows } = await requireDatabase().query(
    `SELECT count(*) FILTER (WHERE issued_at::date=CURRENT_DATE)::int AS "issuedToday",
            count(*) FILTER (WHERE payment_status <> 'paid')::int AS "pendingPayments",
            COALESCE(sum(total_amount) FILTER (WHERE issued_at::date=CURRENT_DATE),0)::text AS "assessedToday"
       FROM challans WHERE officer_id=$1`,
    [officerId],
  );
  const recent = await listIssuedChallans(officerId);
  return {
    officer: { name: scope.officerName, area: scope.area },
    area: { id: scope.areaId, name: scope.area },
    metrics: [
      { label: "Challans Issued Today", value: String(rows[0].issuedToday) },
      {
        label: "Total fine amount issued today",
        value: `₹ ${Number(rows[0].assessedToday).toFixed(2)}`,
      },
      { label: "Pending payments", value: String(rows[0].pendingPayments) },
    ],
    recent: recent.slice(0, 5),
  };
}

function audit(client, actorId, action, resourceType, resourceId, context) {
  return client.query(
    "INSERT INTO audit_logs (actor_id,action,resource_type,resource_id,context) VALUES ($1,$2,$3,$4,$5)",
    [actorId, action, resourceType, resourceId, JSON.stringify(context)],
  );
}

module.exports = {
  MAX_EVIDENCE_FILES,
  MAX_EVIDENCE_BYTES,
  normaliseRegistration,
  isAllowedEvidence,
  findScope,
  getVehicleByRegistration,
  getVehicleDocumentFile,
  verifyDocuments,
  listViolationTypes,
  createChallan,
  listIssuedChallans,
  overview,
  vehicleHistory,
  vehicleUnpaidChallans,
};
