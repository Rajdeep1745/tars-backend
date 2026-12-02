const { requireDatabase, transaction } = require("../../shared/db");

const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const allowedTypes = new Set(["application/pdf", "image/png", "image/jpeg"]);

function isAllowedDocumentFile(file) {
  if (
    !file ||
    !allowedTypes.has(file.type) ||
    file.size <= 0 ||
    file.size > MAX_DOCUMENT_BYTES ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(file.data) ||
    file.data.length % 4 !== 0
  )
    return false;
  const bytes = Buffer.from(file.data, "base64");
  if (bytes.length !== file.size) return false;
  if (file.type === "application/pdf")
    return bytes.subarray(0, 5).toString() === "%PDF-";
  if (file.type === "image/png")
    return bytes
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return (
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9
  );
}

async function ownsVehicle(client, ownerId, vehicleId) {
  const result = await client.query(
    "SELECT 1 FROM vehicles WHERE owner_id=$1 AND id=$2",
    [ownerId, vehicleId],
  );
  return result.rowCount > 0;
}

async function listDocuments(ownerId, vehicleId) {
  const client = requireDatabase();
  if (!(await ownsVehicle(client, ownerId, vehicleId))) return null;
  const { rows } = await client.query(
    `SELECT d.id,d.document_type AS type,d.custom_name AS "customName",
            d.document_number AS number,d.valid_until AS "validUntil",
            d.file_name AS "fileName",d.mime_type AS "mimeType",d.updated_at AS "updatedAt",
            dv.outcome AS "verificationOutcome",dv.note AS "verificationNote",
            dv.verified_at AS "verifiedAt"
       FROM owner_document_uploads d
       LEFT JOIN document_verifications dv ON dv.document_id=d.id
      WHERE d.owner_id=$1 AND (d.vehicle_id=$2 OR d.document_type='driving_licence')
      ORDER BY CASE WHEN d.document_type='driving_licence' THEN 0 ELSE 1 END,d.document_type,d.custom_name`,
    [ownerId, vehicleId],
  );
  return rows;
}

async function saveDocument(ownerId, vehicleId, input, documentId) {
  return transaction((client) =>
    saveDocumentWithClient(client, ownerId, vehicleId, input, documentId),
  );
}

async function saveDocumentWithClient(
  client,
  ownerId,
  vehicleId,
  input,
  documentId,
) {
  if (!(await ownsVehicle(client, ownerId, vehicleId)))
    return { error: "VEHICLE_NOT_FOUND" };

  if (documentId) {
    const existing = await client.query(
      `SELECT id,document_type FROM owner_document_uploads
          WHERE id=$1 AND owner_id=$2 AND (vehicle_id=$3 OR document_type='driving_licence') FOR UPDATE`,
      [documentId, ownerId, vehicleId],
    );
    if (!existing.rowCount) return { error: "DOCUMENT_NOT_FOUND" };
    if (existing.rows[0].document_type !== input.type)
      return { error: "DOCUMENT_TYPE_MISMATCH" };
  } else {
    const existing = await client.query(
      `SELECT id FROM owner_document_uploads
          WHERE owner_id=$1 AND ((document_type='driving_licence' AND $3='driving_licence')
            OR (vehicle_id=$2 AND document_type=$3 AND ($3 <> 'other' OR lower(custom_name)=lower($4))))`,
      [ownerId, vehicleId, input.type, input.customName ?? null],
    );
    if (existing.rowCount) return { error: "DOCUMENT_EXISTS" };
  }

  let documentNumber = input.number;
  if (input.type === "driving_licence") {
    const licence = await client.query(
      "SELECT licence_number FROM driver_licences WHERE owner_id=$1 FOR UPDATE",
      [ownerId],
    );
    if (!licence.rowCount) return { error: "LICENCE_NOT_FOUND" };
    if (
      licence.rows[0].licence_number.replace(/\s/g, "").toUpperCase() !==
      input.number.replace(/\s/g, "").toUpperCase()
    )
      return { error: "LICENCE_MISMATCH" };
    documentNumber = licence.rows[0].licence_number;
    await client.query(
      "UPDATE driver_licences SET expires_at=$2 WHERE owner_id=$1",
      [ownerId, input.validUntil],
    );
  }

  const params = [
    ownerId,
    input.type === "driving_licence" ? null : vehicleId,
    input.type,
    input.customName ?? null,
    documentNumber,
    input.validUntil,
    input.file?.name ?? null,
    input.file?.type ?? null,
    input.file?.data ?? null,
    input.file?.size ?? null,
  ];
  const { rows } = documentId
    ? await client.query(
        `UPDATE owner_document_uploads SET custom_name=$2,document_number=$3,valid_until=$4,
                  file_name=COALESCE($5,file_name),mime_type=COALESCE($6,mime_type),
                  content=COALESCE(decode($7,'base64'),content),byte_size=COALESCE($8,byte_size),updated_at=NOW()
            WHERE id=$1 RETURNING id`,
        [
          documentId,
          input.customName ?? null,
          documentNumber,
          input.validUntil,
          input.file?.name ?? null,
          input.file?.type ?? null,
          input.file?.data ?? null,
          input.file?.size ?? null,
        ],
      )
    : await client.query(
        `INSERT INTO owner_document_uploads
            (owner_id,vehicle_id,document_type,custom_name,document_number,valid_until,
             file_name,mime_type,content,byte_size)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,decode($9,'base64'),$10) RETURNING id`,
        params,
      );
  if (documentId) {
    await client.query(
      `DELETE FROM document_verifications
       WHERE document_id=$1 AND outcome IN ('issue_found','not_available')`,
      [documentId],
    );
  }
  return { id: rows[0].id };
}

async function createVehicle(ownerId, input) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO vehicles (registration_number,make,model,owner_id)
       VALUES ($1,$2,$3,$4) RETURNING id`,
      [input.registration, input.make, input.model, ownerId],
    );
    const vehicleId = rows[0].id;
    for (const document of input.documents) {
      const result = await saveDocumentWithClient(
        client,
        ownerId,
        vehicleId,
        document,
      );
      if (result.error) {
        const error = new Error(result.error);
        error.code = result.error;
        throw error;
      }
    }
    return { id: vehicleId };
  });
}

async function getDocumentFile(ownerId, vehicleId, documentId) {
  const client = requireDatabase();
  if (!(await ownsVehicle(client, ownerId, vehicleId))) return null;
  const { rows } = await client.query(
    `SELECT file_name AS name,mime_type AS type,content
       FROM owner_document_uploads
      WHERE id=$1 AND owner_id=$2 AND (vehicle_id=$3 OR document_type='driving_licence')`,
    [documentId, ownerId, vehicleId],
  );
  return rows[0] ?? null;
}

module.exports = {
  MAX_DOCUMENT_BYTES,
  isAllowedDocumentFile,
  listDocuments,
  saveDocument,
  createVehicle,
  getDocumentFile,
};
