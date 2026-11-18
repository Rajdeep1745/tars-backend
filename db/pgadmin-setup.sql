-- Run this file in pgAdmin Query Tool after creating and connecting to a database named tars.
-- In pgAdmin: Databases > Create > Database > Name: tars, then open Query Tool for tars.
-- This is an idempotent consolidated schema for the current application.
-- It does not load the optional development demo data from db/seeds.
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS
  roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    code TEXT UNIQUE NOT NULL,
    NAME TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    email TEXT UNIQUE,
    password_hash TEXT,
    display_name TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  user_roles (
    user_id UUID NOT NULL REFERENCES users (id),
    role_id UUID NOT NULL REFERENCES roles (id),
    PRIMARY KEY (user_id, role_id)
  );

CREATE TABLE IF NOT EXISTS
  areas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    NAME TEXT UNIQUE NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  login_attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    identifier_hash TEXT NOT NULL,
    attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    succeeded BOOLEAN NOT NULL,
    ip_address INET
  );

CREATE TABLE IF NOT EXISTS
  otp_challenges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    owner_id UUID,
    code_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    attempts_remaining SMALLINT NOT NULL DEFAULT 5,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  violation_types (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    code TEXT UNIQUE NOT NULL,
    NAME TEXT NOT NULL,
    description TEXT NOT NULL,
    fine_amount NUMERIC(12, 2) NOT NULL CHECK (fine_amount > 0),
    fine_effective_from DATE NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  area_manager_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    manager_id UUID NOT NULL REFERENCES users (id),
    area_id UUID NOT NULL REFERENCES areas (id),
    active_from DATE NOT NULL,
    active_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    actor_id UUID REFERENCES users (id),
    ACTION TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id UUID,
    context JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE INDEX IF NOT EXISTS login_attempts_identifier_idx ON login_attempts (identifier_hash, attempted_at DESC);

CREATE INDEX IF NOT EXISTS area_manager_assignment_active_idx ON area_manager_assignments (manager_id, active_from DESC);

CREATE INDEX IF NOT EXISTS audit_logs_actor_created_idx ON audit_logs (actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS
  owners (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    user_id UUID UNIQUE REFERENCES users (id),
    mobile TEXT UNIQUE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  vehicles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    registration_number TEXT UNIQUE NOT NULL,
    make TEXT NOT NULL,
    model TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  owner_vehicles (
    owner_id UUID NOT NULL REFERENCES owners (id),
    vehicle_id UUID NOT NULL REFERENCES vehicles (id),
    approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (owner_id, vehicle_id)
  );

CREATE TABLE IF NOT EXISTS
  driver_licences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    owner_id UUID NOT NULL REFERENCES owners (id),
    licence_number TEXT UNIQUE NOT NULL,
    expires_at DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  challans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    challan_number TEXT UNIQUE NOT NULL,
    vehicle_id UUID NOT NULL REFERENCES vehicles (id),
    area_id UUID REFERENCES areas (id),
    issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
    payment_status TEXT NOT NULL DEFAULT 'unpaid',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  challan_violations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    challan_id UUID NOT NULL REFERENCES challans (id),
    violation_type_id UUID REFERENCES violation_types (id),
    fine_snapshot NUMERIC(12, 2) NOT NULL CHECK (fine_snapshot >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  evidence_files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    challan_id UUID REFERENCES challans (id),
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    storage_key TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    challan_id UUID NOT NULL REFERENCES challans (id),
    provider_reference TEXT UNIQUE NOT NULL,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  payment_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    payment_id UUID NOT NULL REFERENCES payments (id),
    provider_event_id TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  appeals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    appeal_reference TEXT UNIQUE NOT NULL,
    owner_id UUID NOT NULL REFERENCES owners (id),
    challan_id UUID NOT NULL REFERENCES challans (id),
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'submitted',
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  appeal_status_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    appeal_id UUID NOT NULL REFERENCES appeals (id),
    status TEXT NOT NULL,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  appeal_evidence (
    appeal_id UUID NOT NULL REFERENCES appeals (id),
    evidence_file_id UUID NOT NULL REFERENCES evidence_files (id),
    PRIMARY KEY (appeal_id, evidence_file_id)
  );

CREATE TABLE IF NOT EXISTS
  notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    owner_id UUID NOT NULL REFERENCES owners (id),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    TYPE TEXT NOT NULL,
    reference TEXT,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE IF NOT EXISTS
  notification_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    notification_id UUID NOT NULL REFERENCES notifications (id),
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    attempt_count SMALLINT NOT NULL DEFAULT 0,
    delivered_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'otp_challenges_owner_fk'
  ) THEN
    ALTER TABLE otp_challenges
      ADD CONSTRAINT otp_challenges_owner_fk
      FOREIGN KEY (owner_id) REFERENCES owners(id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS
  officer_area_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    officer_id UUID NOT NULL REFERENCES users (id),
    area_id UUID NOT NULL REFERENCES areas (id),
    manager_id UUID NOT NULL REFERENCES users (id),
    active_from DATE NOT NULL,
    active_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

ALTER TABLE challans
ADD COLUMN IF NOT EXISTS officer_id UUID REFERENCES users (id);

ALTER TABLE challans
ADD COLUMN IF NOT EXISTS LOCATION TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS officer_assignment_active_idx ON officer_area_assignments (officer_id)
WHERE
  active_to IS NULL;

CREATE INDEX IF NOT EXISTS officer_assignment_area_idx ON officer_area_assignments (area_id, active_from DESC)
WHERE
  active_to IS NULL;

CREATE INDEX IF NOT EXISTS otp_challenges_active_idx ON otp_challenges (id, expires_at)
WHERE
  consumed_at IS NULL;

CREATE INDEX IF NOT EXISTS challans_vehicle_issued_idx ON challans (vehicle_id, issued_at DESC);

CREATE INDEX IF NOT EXISTS payments_challan_status_idx ON payments (challan_id, status);

CREATE INDEX IF NOT EXISTS appeals_owner_submitted_idx ON appeals (owner_id, submitted_at DESC);

CREATE INDEX IF NOT EXISTS notifications_owner_created_idx ON notifications (owner_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS area_manager_single_active_idx ON area_manager_assignments (manager_id)
WHERE
  active_to IS NULL;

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

-- Police officer document-review and enforcement records.
CREATE TABLE IF NOT EXISTS
  vehicle_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    vehicle_id UUID NOT NULL REFERENCES vehicles (id),
    document_type TEXT NOT NULL CHECK (
      document_type IN (
        'registration_certificate',
        'insurance',
        'pollution_certificate'
      )
    ),
    document_number TEXT,
    valid_until DATE,
    status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'expired', 'unavailable')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (vehicle_id, document_type)
  );

CREATE TABLE IF NOT EXISTS
  document_verifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    vehicle_id UUID NOT NULL REFERENCES vehicles (id),
    officer_id UUID NOT NULL REFERENCES users (id),
    area_id UUID NOT NULL REFERENCES areas (id),
    document_type TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (
      outcome IN ('verified', 'issue_found', 'not_available')
    ),
    note TEXT,
    verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE INDEX IF NOT EXISTS vehicle_documents_vehicle_idx ON vehicle_documents (vehicle_id);

CREATE INDEX IF NOT EXISTS document_verifications_vehicle_idx ON document_verifications (vehicle_id, verified_at DESC);

CREATE INDEX IF NOT EXISTS challans_officer_issued_idx ON challans (officer_id, issued_at DESC);

INSERT INTO
  roles (code, NAME)
VALUES
  ('system_admin', 'System Administrator'),
  ('area_manager', 'Area Manager'),
  ('police_officer', 'Police Officer'),
  ('vehicle_owner', 'Vehicle Owner') ON CONFLICT (code)
DO NOTHING;

INSERT INTO
  areas (NAME)
VALUES
  ('Bengaluru Central') ON CONFLICT (NAME)
DO NOTHING;

INSERT INTO
  users (email, password_hash, display_name)
VALUES
  (
    'admin@tars.local',
    crypt ('Tars@2026', gen_salt ('bf')),
    'Ananya Rao'
  ),
  (
    'manager@tars.local',
    crypt ('Tars@2026', gen_salt ('bf')),
    'Vikram Menon'
  ),
  (
    'officer@tars.local',
    crypt ('Tars@2026', gen_salt ('bf')),
    'Inspector Arjun Shah'
  ) ON CONFLICT (email)
DO NOTHING;

INSERT INTO
  user_roles (user_id, role_id)
SELECT
  users.id,
  roles.id
FROM
  users
  JOIN roles ON (
    users.email = 'admin@tars.local'
    AND roles.code = 'system_admin'
  )
  OR (
    users.email = 'manager@tars.local'
    AND roles.code = 'area_manager'
  )
  OR (
    users.email = 'officer@tars.local'
    AND roles.code = 'police_officer'
  ) ON CONFLICT
DO NOTHING;

INSERT INTO
  area_manager_assignments (manager_id, area_id, active_from)
SELECT
  users.id,
  areas.id,
  CURRENT_DATE
FROM
  users
  CROSS JOIN areas
WHERE
  users.email = 'manager@tars.local'
  AND areas.name = 'Bengaluru Central'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      area_manager_assignments existing
    WHERE
      existing.manager_id = users.id
      AND existing.area_id = areas.id
      AND existing.active_to IS NULL
  );
