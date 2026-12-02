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
       JOIN area_manager_assignments ma ON ma.manager_id=oa.manager_id AND ma.active_from <= CURRENT_DATE
       JOIN areas a ON a.id=ma.area_id AND a.is_active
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
            owner.display_name AS "ownerName",owner.mobile AS "ownerMobile",
            COALESCE((SELECT count(*) FROM challans c WHERE c.vehicle_id=v.id AND c.payment_status <> 'paid'
              AND NOT EXISTS (SELECT 1 FROM appeals ap WHERE ap.challan_id=c.id AND ap.status='approved')),0)::int AS "pendingChallans",
            COALESCE((SELECT json_agg(json_build_object('type',d.document_type,'number',d.document_number,'validUntil',d.valid_until,'status',
              CASE WHEN d.valid_until IS NOT NULL AND d.valid_until < CURRENT_DATE THEN 'expired' ELSE d.status END) ORDER BY d.document_type)
              FROM vehicle_documents d WHERE d.vehicle_id=v.id),'[]'::json) AS documents,
            COALESCE((SELECT json_agg(json_build_object('type','driving_licence','number',dl.licence_number,'validUntil',dl.expires_at,'status',
              CASE WHEN dl.expires_at IS NOT NULL AND dl.expires_at < CURRENT_DATE THEN 'expired' ELSE 'available' END))
              FROM owner_vehicles ov JOIN driver_licences dl ON dl.owner_id=ov.owner_id WHERE ov.vehicle_id=v.id),'[]'::json) AS "driverLicences"
       FROM vehicles v LEFT JOIN owner_vehicles ov ON ov.vehicle_id=v.id
       LEFT JOIN users owner ON owner.id=ov.owner_id
      WHERE upper(replace(replace(v.registration_number,' ',''),'-',''))=$1 LIMIT 1`,
    [normaliseRegistration(registration)],
  );
  const vehicle = rows[0];
  return vehicle
    ? {
        ...vehicle,
        documents: [...vehicle.documents, ...vehicle.driverLicences],
      }
    : null;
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
    for (const verification of verifications) {
      await client.query(
        `INSERT INTO document_verifications (vehicle_id,officer_id,area_id,document_type,outcome,note)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          vehicleId,
          officerId,
          scope.areaId,
          verification.documentType,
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
  const { rows } = await requireDatabase().query(
    `SELECT v.id,v.code,v.name,v.description,v.fine_amount::text AS amount
       FROM violation_types v
      WHERE v.is_active AND v.fine_effective_from <= CURRENT_DATE
      ORDER BY v.name`,
  );
  return rows;
}

async function createChallan(officerId, input) {
  return transaction(async (client) => {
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
          AND v.fine_effective_from <= CURRENT_DATE`,
      [input.violationIds],
    );
    if (rules.rowCount !== input.violationIds.length)
      return { error: "VIOLATION_RULE_UNAVAILABLE" };
    const total = rules.rows.reduce(
      (sum, item) => sum + Number(item.amount),
      0,
    );
    const inserted = await client.query(
      `INSERT INTO challans (challan_number,vehicle_id,area_id,officer_id,location,total_amount,payment_status)
       VALUES ('CHL-' || to_char(CURRENT_DATE,'YYYY') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)), $1,$2,$3,$4,$5,'unpaid')
       RETURNING id,challan_number AS number,issued_at AS "issuedAt",location,total_amount::text AS total,payment_status AS "paymentStatus"`,
      [input.vehicleId, scope.areaId, officerId, input.location, total],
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
      "SELECT owner.id FROM owner_vehicles ov JOIN users owner ON owner.id=ov.owner_id WHERE ov.vehicle_id=$1 LIMIT 1",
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
  verifyDocuments,
  listViolationTypes,
  createChallan,
  listIssuedChallans,
  overview,
  vehicleHistory,
};
