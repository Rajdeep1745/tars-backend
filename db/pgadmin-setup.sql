-- Run this file in pgAdmin Query Tool after creating and connecting to a database named tars.
-- In pgAdmin: Databases > Create > Database > Name: tars, then open Query Tool for tars.
-- Fresh local development setup: current schema and administrator only.
-- Run only on a new database; this file does not apply upgrades to existing databases.
BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile TEXT UNIQUE NOT NULL CHECK (mobile ~ '^[0-9]{10}$'),
  role TEXT NOT NULL CHECK (
    role IN (
      'system_admin',
      'area_manager',
      'police_officer',
      'vehicle_owner'
    )
  ),
  display_name TEXT NOT NULL,
  officer_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS areas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  NAME TEXT UNIQUE NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS violation_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  NAME TEXT NOT NULL,
  description TEXT NOT NULL,
  fine_amount NUMERIC(12, 2) NOT NULL CHECK (fine_amount > 0),
  fine_effective_from DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS area_manager_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manager_id UUID NOT NULL REFERENCES users (id),
  area_id UUID NOT NULL REFERENCES areas (id),
  active_from DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users (id) ON DELETE SET NULL,
  ACTION TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id UUID,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS area_manager_assignment_active_idx ON area_manager_assignments (manager_id, active_from DESC);

CREATE INDEX IF NOT EXISTS audit_logs_actor_created_idx ON audit_logs (actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users (id),
  registration_number TEXT UNIQUE NOT NULL,
  make TEXT NOT NULL,
  model TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS driver_licences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users (id),
  licence_number TEXT UNIQUE NOT NULL,
  expires_at DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS challans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challan_number TEXT UNIQUE NOT NULL,
  vehicle_id UUID NOT NULL REFERENCES vehicles (id),
  officer_id UUID REFERENCES users (id),
  area_id UUID NOT NULL REFERENCES areas (id),
  LOCATION TEXT,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS challans_area_idx ON challans (area_id);

CREATE TABLE IF NOT EXISTS challan_violations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challan_id UUID NOT NULL REFERENCES challans (id),
  violation_type_id UUID REFERENCES violation_types (id),
  fine_snapshot NUMERIC(12, 2) NOT NULL CHECK (fine_snapshot >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scheduled_fine_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  violation_type_id UUID NOT NULL REFERENCES violation_types (id),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  effective_from DATE NOT NULL,
  created_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (violation_type_id, effective_from)
);

CREATE INDEX IF NOT EXISTS scheduled_fine_changes_due_idx ON scheduled_fine_changes (effective_from);

CREATE OR REPLACE FUNCTION apply_due_fine_changes (
  as_of DATE DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE change RECORD; previous RECORD;
BEGIN
  -- All pricing writes use this transaction lock, including concurrent API instances.
  PERFORM pg_advisory_xact_lock(847291, 1);
  FOR change IN SELECT * FROM scheduled_fine_changes WHERE effective_from <= as_of
    ORDER BY effective_from,violation_type_id FOR UPDATE
  LOOP
    SELECT fine_amount,fine_effective_from INTO previous FROM violation_types
      WHERE id=change.violation_type_id FOR UPDATE;
    UPDATE violation_types SET fine_amount=change.amount,
      fine_effective_from=change.effective_from,updated_at=NOW()
      WHERE id=change.violation_type_id;
    INSERT INTO audit_logs(actor_id,action,resource_type,resource_id,context)
      VALUES(change.created_by,'SCHEDULED_FINE_APPLIED','violation_type',change.violation_type_id,
        jsonb_build_object('previousAmount',previous.fine_amount,'previousEffectiveFrom',previous.fine_effective_from,
        'amount',change.amount,'effectiveFrom',change.effective_from,'scheduledChangeId',change.id));
    DELETE FROM scheduled_fine_changes WHERE id=change.id;
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS evidence_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challan_id UUID REFERENCES challans (id),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challan_id UUID NOT NULL UNIQUE REFERENCES challans (id),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appeal_reference TEXT UNIQUE NOT NULL,
  owner_id UUID NOT NULL REFERENCES users (id),
  challan_id UUID NOT NULL REFERENCES challans (id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted',
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS appeal_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appeal_id UUID NOT NULL REFERENCES appeals (id),
  status TEXT NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS appeal_evidence (
  appeal_id UUID NOT NULL REFERENCES appeals (id),
  evidence_file_id UUID NOT NULL REFERENCES evidence_files (id),
  PRIMARY KEY (appeal_id, evidence_file_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users (id),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  TYPE TEXT NOT NULL,
  reference TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS officer_area_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  officer_id UUID NOT NULL REFERENCES users (id),
  area_id UUID NOT NULL REFERENCES areas (id),
  active_from DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS officer_assignment_unique_officer_idx ON officer_area_assignments (officer_id);

CREATE INDEX IF NOT EXISTS officer_assignment_area_idx ON officer_area_assignments (area_id, active_from DESC);

CREATE OR REPLACE VIEW officer_assignments_with_manager AS
SELECT
  assignment.*,
  manager_assignment.manager_id
FROM
  officer_area_assignments assignment
  LEFT JOIN area_manager_assignments manager_assignment ON manager_assignment.area_id = assignment.area_id;

CREATE INDEX IF NOT EXISTS challans_vehicle_issued_idx ON challans (vehicle_id, issued_at DESC);

CREATE INDEX IF NOT EXISTS vehicles_owner_idx ON vehicles (owner_id);

CREATE INDEX IF NOT EXISTS appeals_owner_submitted_idx ON appeals (owner_id, submitted_at DESC);

CREATE INDEX IF NOT EXISTS notifications_owner_created_idx ON notifications (owner_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS area_manager_single_active_idx ON area_manager_assignments (manager_id);

CREATE UNIQUE INDEX IF NOT EXISTS area_manager_area_single_active_idx ON area_manager_assignments (area_id);

CREATE UNIQUE INDEX IF NOT EXISTS appeal_single_active_idx ON appeals (challan_id)
WHERE
  status NOT IN ('withdrawn', 'resolved', 'approved', 'rejected');

-- Persisted evidence is used by owner appeals and police-officer challan issuance.
ALTER TABLE evidence_files
ADD COLUMN IF NOT EXISTS CONTENT BYTEA;

ALTER TABLE evidence_files
ADD COLUMN IF NOT EXISTS byte_size INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'evidence_files_byte_size_check'
  ) THEN
    ALTER TABLE evidence_files
      ADD CONSTRAINT evidence_files_byte_size_check
      CHECK (byte_size IS NULL OR byte_size > 0);
  END IF;
END $$;

-- An owner can submit only one appeal for a challan, including after rejection.
-- Resolve historical duplicate appeals before adding this index to an existing database.
CREATE UNIQUE INDEX IF NOT EXISTS appeal_single_per_challan_idx ON appeals (challan_id);

CREATE TABLE IF NOT EXISTS owner_document_uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users (id),
  vehicle_id UUID REFERENCES vehicles (id),
  document_type TEXT NOT NULL CHECK (
    document_type IN (
      'driving_licence',
      'pollution_certificate',
      'registration_certificate',
      'insurance',
      'other'
    )
  ),
  custom_name TEXT,
  document_number TEXT NOT NULL,
  valid_until DATE NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (
    mime_type IN ('application/pdf', 'image/png', 'image/jpeg')
  ),
  content BYTEA NOT NULL,
  byte_size INTEGER NOT NULL CHECK (
    byte_size > 0
    AND byte_size <= 5242880
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (
      document_type = 'driving_licence'
      AND vehicle_id IS NULL
      AND custom_name IS NULL
    )
    OR (
      document_type = 'other'
      AND vehicle_id IS NOT NULL
      AND NULLIF(trim(custom_name), '') IS NOT NULL
    )
    OR (
      document_type NOT IN ('driving_licence', 'other')
      AND vehicle_id IS NOT NULL
      AND custom_name IS NULL
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS owner_document_one_licence ON owner_document_uploads (owner_id)
WHERE
  document_type = 'driving_licence';

CREATE UNIQUE INDEX IF NOT EXISTS owner_document_one_vehicle_type ON owner_document_uploads (vehicle_id, document_type)
WHERE
  document_type <> 'other';

CREATE UNIQUE INDEX IF NOT EXISTS owner_document_other_name ON owner_document_uploads (vehicle_id, lower(custom_name))
WHERE
  document_type = 'other';

CREATE INDEX IF NOT EXISTS owner_document_vehicle_idx ON owner_document_uploads (vehicle_id);

-- One current officer review per uploaded document. Audit logs retain later changes.
CREATE TABLE IF NOT EXISTS document_verifications (
  document_id UUID PRIMARY KEY REFERENCES owner_document_uploads (id) ON DELETE CASCADE,
  officer_id UUID NOT NULL REFERENCES users (id),
  outcome TEXT NOT NULL CHECK (
    outcome IN ('verified', 'issue_found', 'not_available')
  ),
  note TEXT,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS challans_officer_issued_idx ON challans (officer_id, issued_at DESC);

INSERT INTO
  users (mobile, role, display_name)
VALUES
  ('0000000000', 'system_admin', 'Jinea Saha')
ON CONFLICT (mobile) DO NOTHING;

COMMIT;
