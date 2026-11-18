-- Vehicle-owner self-service domain. Apply after 001_foundation.sql.
CREATE TABLE
  owners (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    user_id UUID UNIQUE REFERENCES users (id),
    mobile TEXT UNIQUE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE
  vehicles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    registration_number TEXT UNIQUE NOT NULL,
    make TEXT NOT NULL,
    model TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE
  owner_vehicles (
    owner_id UUID NOT NULL REFERENCES owners (id),
    vehicle_id UUID NOT NULL REFERENCES vehicles (id),
    approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (owner_id, vehicle_id)
  );

CREATE TABLE
  driver_licences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    owner_id UUID NOT NULL REFERENCES owners (id),
    licence_number TEXT UNIQUE NOT NULL,
    expires_at DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE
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

CREATE TABLE
  challan_violations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    challan_id UUID NOT NULL REFERENCES challans (id),
    violation_type_id UUID REFERENCES violation_types (id),
    fine_snapshot NUMERIC(12, 2) NOT NULL CHECK (fine_snapshot >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE
  evidence_files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    challan_id UUID REFERENCES challans (id),
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    storage_key TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE
  payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    challan_id UUID NOT NULL REFERENCES challans (id),
    provider_reference TEXT UNIQUE NOT NULL,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE
  payment_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    payment_id UUID NOT NULL REFERENCES payments (id),
    provider_event_id TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE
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

CREATE TABLE
  appeal_status_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    appeal_id UUID NOT NULL REFERENCES appeals (id),
    status TEXT NOT NULL,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE TABLE
  appeal_evidence (
    appeal_id UUID NOT NULL REFERENCES appeals (id),
    evidence_file_id UUID NOT NULL REFERENCES evidence_files (id),
    PRIMARY KEY (appeal_id, evidence_file_id)
  );

CREATE TABLE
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

CREATE TABLE
  notification_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    notification_id UUID NOT NULL REFERENCES notifications (id),
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    attempt_count SMALLINT NOT NULL DEFAULT 0,
    delivered_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

CREATE INDEX challans_vehicle_issued_idx ON challans (vehicle_id, issued_at DESC);

CREATE INDEX payments_challan_status_idx ON payments (challan_id, status);

CREATE INDEX appeals_owner_submitted_idx ON appeals (owner_id, submitted_at DESC);

CREATE INDEX notifications_owner_created_idx ON notifications (owner_id, created_at DESC);