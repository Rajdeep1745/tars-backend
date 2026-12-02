-- Retire legacy vehicle metadata and keep one current review per uploaded file.
-- Historical rows remain available in the archive for audit and recovery.
BEGIN;

CREATE TABLE IF NOT EXISTS retired_document_records (
  source_table TEXT NOT NULL,
  legacy_id UUID NOT NULL,
  record JSONB NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (source_table, legacy_id)
);

INSERT INTO
  retired_document_records (source_table, legacy_id, record)
SELECT
  'vehicle_documents',
  id,
  to_jsonb(legacy)
FROM
  vehicle_documents legacy
ON CONFLICT DO NOTHING;

INSERT INTO
  retired_document_records (source_table, legacy_id, record)
SELECT
  'document_verifications',
  id,
  to_jsonb(legacy)
FROM
  document_verifications legacy
ON CONFLICT DO NOTHING;

CREATE TEMP TABLE current_document_reviews ON
COMMIT
DROP AS
SELECT DISTINCT
  ON (upload.id) upload.id AS document_id,
  review.officer_id,
  review.outcome,
  review.note,
  review.verified_at
FROM
  document_verifications review
  JOIN owner_document_uploads upload ON (
    review.document_type = upload.document_type
    OR review.document_type = 'other:' || upload.id::text
  )
  AND (
    review.vehicle_id = upload.vehicle_id
    OR (
      upload.document_type = 'driving_licence'
      AND EXISTS (
        SELECT
          1
        FROM
          owner_vehicles linked
        WHERE
          linked.owner_id = upload.owner_id
          AND linked.vehicle_id = review.vehicle_id
      )
    )
  )
ORDER BY
  upload.id,
  review.verified_at DESC,
  review.id DESC;

DROP TABLE document_verifications;

DROP TABLE vehicle_documents;

CREATE TABLE document_verifications (
  document_id UUID PRIMARY KEY REFERENCES owner_document_uploads (id) ON DELETE CASCADE,
  officer_id UUID NOT NULL REFERENCES users (id),
  outcome TEXT NOT NULL CHECK (
    outcome IN ('verified', 'issue_found', 'not_available')
  ),
  note TEXT,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO
  document_verifications (
    document_id,
    officer_id,
    outcome,
    note,
    verified_at
  )
SELECT
  document_id,
  officer_id,
  outcome,
  note,
  verified_at
FROM
  current_document_reviews;

COMMIT;
