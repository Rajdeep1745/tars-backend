-- Run this file in pgAdmin Query Tool after creating and connecting to a database named tars.
-- In pgAdmin: Databases > Create > Database > Name: tars, then open Query Tool for tars.
-- Fresh local development setup: current schema and all demo records in one transaction.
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
  registration_number TEXT UNIQUE NOT NULL,
  make TEXT NOT NULL,
  model TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS owner_vehicles (
  owner_id UUID NOT NULL REFERENCES users (id),
  vehicle_id UUID NOT NULL REFERENCES vehicles (id),
  approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (owner_id, vehicle_id)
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
  area_id UUID REFERENCES areas (id),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS challan_violations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challan_id UUID NOT NULL REFERENCES challans (id),
  violation_type_id UUID REFERENCES violation_types (id),
  fine_snapshot NUMERIC(12, 2) NOT NULL CHECK (fine_snapshot >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
  challan_id UUID NOT NULL REFERENCES challans (id),
  provider_reference TEXT UNIQUE NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL REFERENCES payments (id),
  provider_event_id TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id UUID NOT NULL REFERENCES notifications (id),
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  attempt_count SMALLINT NOT NULL DEFAULT 0,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS officer_area_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  officer_id UUID NOT NULL REFERENCES users (id),
  manager_id UUID NOT NULL REFERENCES users (id),
  active_from DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE challans
ADD COLUMN IF NOT EXISTS officer_id UUID REFERENCES users (id);

ALTER TABLE challans
ADD COLUMN IF NOT EXISTS LOCATION TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS officer_assignment_unique_officer_idx ON officer_area_assignments (officer_id);

CREATE INDEX IF NOT EXISTS officer_assignment_manager_idx ON officer_area_assignments (manager_id, active_from DESC);

CREATE INDEX IF NOT EXISTS challans_vehicle_issued_idx ON challans (vehicle_id, issued_at DESC);

CREATE INDEX IF NOT EXISTS payments_challan_status_idx ON payments (challan_id, status);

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
  areas (NAME)
VALUES
  ('Bengaluru Central')
ON CONFLICT (NAME) DO NOTHING;

INSERT INTO
  users (mobile, role, display_name)
VALUES
  ('0000000000', 'system_admin', 'Ananya Rao'),
  ('0000000004', 'area_manager', 'Vikram Menon'),
  (
    '0000000005',
    'police_officer',
    'Inspector Arjun Shah'
  )
ON CONFLICT (mobile) DO NOTHING;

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
  users.mobile = '0000000004'
  AND areas.name = 'Bengaluru Central'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      area_manager_assignments existing
    WHERE
      existing.manager_id = users.id
      AND existing.area_id = areas.id
  );

-- Demo owner and vehicle records.
INSERT INTO
  users (mobile, role, display_name)
VALUES
  ('9876543210', 'vehicle_owner', 'Priya Nair')
ON CONFLICT (mobile) DO UPDATE
SET
  display_name = EXCLUDED.display_name;

INSERT INTO
  driver_licences (owner_id, licence_number)
SELECT
  o.id,
  'KA01 20210001234'
FROM
  users o
WHERE
  o.mobile = '9876543210'
ON CONFLICT (licence_number) DO NOTHING;

INSERT INTO
  vehicles (registration_number, make, model)
VALUES
  ('KA01AB1234', 'Tata Nexon', 'SUV'),
  ('KA03CD5678', 'Honda City', 'Sedan')
ON CONFLICT (registration_number) DO NOTHING;

INSERT INTO
  owner_vehicles (owner_id, vehicle_id)
SELECT
  o.id,
  v.id
FROM
  users o
  CROSS JOIN vehicles v
WHERE
  o.mobile = '9876543210'
  AND v.registration_number IN ('KA01AB1234', 'KA03CD5678')
ON CONFLICT DO NOTHING;

INSERT INTO
  challans (
    challan_number,
    vehicle_id,
    area_id,
    issued_at,
    total_amount,
    payment_status
  )
SELECT
  'TARS-2026-000184',
  v.id,
  a.id,
  '2026-11-05T08:30:00Z',
  1500.00,
  'unpaid'
FROM
  vehicles v
  CROSS JOIN areas a
WHERE
  v.registration_number = 'KA03CD5678'
  AND a.name = 'Bengaluru Central'
ON CONFLICT (challan_number) DO NOTHING;

-- Additional areas give the administration portal a realistic jurisdiction list.
INSERT INTO
  areas (NAME)
VALUES
  ('Bengaluru East'),
  ('Bengaluru South'),
  ('Bengaluru North')
ON CONFLICT (NAME) DO NOTHING;

-- Bengaluru Central test challans: one with no appeal and two manager-review scenarios.
INSERT INTO
  challans (
    challan_number,
    vehicle_id,
    area_id,
    issued_at,
    total_amount,
    payment_status
  )
SELECT
  DATA.number,
  v.id,
  a.id,
  DATA.issued_at::timestamptz,
  DATA.amount::NUMERIC,
  DATA.payment_status
FROM
  (
    VALUES
      (
        'TARS-2026-000185',
        'KA01AB1234',
        '2026-11-07T10:15:00Z',
        '1000.00',
        'unpaid'
      ),
      (
        'TARS-2026-000186',
        'KA03CD5678',
        '2026-11-09T16:40:00Z',
        '500.00',
        'unpaid'
      ),
      (
        'TARS-2026-000187',
        'KA01AB1234',
        '2026-11-11T09:25:00Z',
        '2000.00',
        'unpaid'
      )
  ) AS DATA (
    number,
    registration,
    issued_at,
    amount,
    payment_status
  )
  JOIN vehicles v ON v.registration_number = DATA.registration
  JOIN areas a ON a.name = 'Bengaluru Central'
ON CONFLICT (challan_number) DO NOTHING;

INSERT INTO
  appeals (
    appeal_reference,
    owner_id,
    challan_id,
    reason,
    status
  )
SELECT
  'APL-2026-000002',
  o.id,
  c.id,
  'The road signage was obscured by temporary construction works.',
  'under_review'
FROM
  users o
  JOIN challans c ON c.challan_number = 'TARS-2026-000185'
WHERE
  o.mobile = '9876543210'
ON CONFLICT (appeal_reference) DO NOTHING;

INSERT INTO
  appeal_status_history (appeal_id, status, note)
SELECT
  a.id,
  'under_review',
  'Appeal assigned to Bengaluru Central for review.'
FROM
  appeals a
WHERE
  a.appeal_reference = 'APL-2026-000002'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      appeal_status_history h
    WHERE
      h.appeal_id = a.id
      AND h.status = 'under_review'
  );

INSERT INTO
  appeals (
    appeal_reference,
    owner_id,
    challan_id,
    reason,
    status
  )
SELECT
  'APL-2026-000003',
  o.id,
  c.id,
  'The vehicle was parked only briefly while assisting a passenger.',
  'submitted'
FROM
  users o
  JOIN challans c ON c.challan_number = 'TARS-2026-000186'
WHERE
  o.mobile = '9876543210'
ON CONFLICT (appeal_reference) DO NOTHING;

INSERT INTO
  appeal_status_history (appeal_id, status, note)
SELECT
  a.id,
  'submitted',
  'Appeal received and awaiting manager review.'
FROM
  appeals a
WHERE
  a.appeal_reference = 'APL-2026-000003'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      appeal_status_history h
    WHERE
      h.appeal_id = a.id
      AND h.status = 'submitted'
  );

-- Demo violation types, officer assignment, and challan snapshots.
INSERT INTO
  violation_types (
    code,
    NAME,
    description,
    fine_amount,
    fine_effective_from
  )
VALUES
  (
    'SIGNAL-RED',
    'Red light violation',
    'Crossing a signal after it turns red.',
    1000.00,
    DATE '2026-01-01'
  ),
  (
    'SPEED-OVER',
    'Overspeeding',
    'Exceeding the posted speed limit.',
    2000.00,
    DATE '2026-01-01'
  ),
  (
    'HELMET-NONE',
    'Helmet not worn',
    'Rider or pillion passenger without an approved helmet.',
    500.00,
    DATE '2026-01-01'
  )
ON CONFLICT (code) DO UPDATE
SET
  fine_amount = EXCLUDED.fine_amount,
  fine_effective_from = EXCLUDED.fine_effective_from;

INSERT INTO
  officer_area_assignments (officer_id, manager_id, active_from)
SELECT
  officer.id,
  manager.id,
  CURRENT_DATE
FROM
  users officer
  CROSS JOIN areas AREA
  CROSS JOIN users manager
WHERE
  officer.mobile = '0000000005'
  AND manager.mobile = '0000000004'
  AND AREA.name = 'Bengaluru Central'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      officer_area_assignments existing
    WHERE
      existing.officer_id = officer.id
  );

UPDATE challans
SET
  officer_id = (
    SELECT
      id
    FROM
      users
    WHERE
      mobile = '0000000005'
  ),
  LOCATION = COALESCE(LOCATION, 'Bengaluru Central')
WHERE
  officer_id IS NULL;

INSERT INTO
  challan_violations (challan_id, violation_type_id, fine_snapshot)
SELECT
  challan.id,
  violation.id,
  LEAST(challan.total_amount, violation.fine_amount)
FROM
  challans challan
  JOIN violation_types violation ON violation.code = 'SIGNAL-RED'
WHERE
  NOT EXISTS (
    SELECT
      1
    FROM
      challan_violations existing
    WHERE
      existing.challan_id = challan.id
  );

-- Additional jurisdiction, payment, appeal, and notification scenarios.
INSERT INTO
  areas (NAME)
VALUES
  ('Mysuru Central'),
  ('Mysuru East'),
  ('Bengaluru West')
ON CONFLICT (NAME) DO NOTHING;

INSERT INTO
  users (mobile, role, display_name)
VALUES
  ('0000000001', 'area_manager', 'Meera Iyer'),
  ('0000000003', 'area_manager', 'Rohan Das'),
  (
    '0000000006',
    'police_officer',
    'Inspector Kavya Rao'
  ),
  (
    '0000000007',
    'police_officer',
    'Inspector Nikhil Sen'
  ),
  ('9888800001', 'vehicle_owner', 'Arun Kumar'),
  ('9888800002', 'vehicle_owner', 'Sneha Bose')
ON CONFLICT (mobile) DO UPDATE
SET
  display_name = EXCLUDED.display_name;

INSERT INTO
  area_manager_assignments (manager_id, area_id, active_from)
SELECT
  u.id,
  a.id,
  DATE '2026-01-01'
FROM
  users u
  JOIN areas a ON (
    u.mobile = '0000000001'
    AND a.name = 'Mysuru Central'
  )
  OR (
    u.mobile = '0000000003'
    AND a.name = 'Mysuru East'
  )
WHERE
  NOT EXISTS (
    SELECT
      1
    FROM
      area_manager_assignments ama
    WHERE
      ama.manager_id = u.id
  );

INSERT INTO
  officer_area_assignments (officer_id, manager_id, active_from)
SELECT
  officer.id,
  manager.id,
  DATE '2026-01-01'
FROM
  users officer
  JOIN users manager ON (
    officer.mobile = '0000000006'
    AND manager.mobile = '0000000001'
  )
  OR (
    officer.mobile = '0000000007'
    AND manager.mobile = '0000000003'
  )
  JOIN areas AREA ON (
    officer.mobile = '0000000006'
    AND AREA.name = 'Mysuru Central'
  )
  OR (
    officer.mobile = '0000000007'
    AND AREA.name = 'Mysuru East'
  )
WHERE
  NOT EXISTS (
    SELECT
      1
    FROM
      officer_area_assignments oa
    WHERE
      oa.officer_id = officer.id
  );

INSERT INTO
  driver_licences (owner_id, licence_number, expires_at)
SELECT
  o.id,
  CASE o.mobile
    WHEN '9888800001' THEN 'KA09 20200001111'
    ELSE 'KA09 20200002222'
  END,
  DATE '2035-12-31'
FROM
  users o
WHERE
  o.mobile IN ('9888800001', '9888800002')
ON CONFLICT (licence_number) DO NOTHING;

INSERT INTO
  vehicles (registration_number, make, model)
VALUES
  ('KA09MN1001', 'Mahindra', 'XUV300'),
  ('KA09MN1002', 'TVS', 'Ntorq'),
  ('KA09SN2001', 'Hyundai', 'i20')
ON CONFLICT (registration_number) DO NOTHING;

INSERT INTO
  owner_vehicles (owner_id, vehicle_id)
SELECT
  o.id,
  v.id
FROM
  users o
  JOIN vehicles v ON (
    o.mobile = '9888800001'
    AND v.registration_number IN ('KA09MN1001', 'KA09MN1002')
  )
  OR (
    o.mobile = '9888800002'
    AND v.registration_number = 'KA09SN2001'
  )
ON CONFLICT DO NOTHING;

INSERT INTO
  violation_types (
    code,
    NAME,
    description,
    fine_amount,
    fine_effective_from
  )
VALUES
  (
    'PARK-NO',
    'No-parking violation',
    'Parking in a designated no-parking zone.',
    1000.00,
    DATE '2026-01-01'
  ),
  (
    'SEATBELT-NONE',
    'Seat belt not worn',
    'Driver not wearing the required seat belt.',
    500.00,
    DATE '2026-01-01'
  ),
  (
    'PHONE-USE',
    'Mobile phone use while driving',
    'Using a hand-held mobile phone while operating a vehicle.',
    5000.00,
    DATE '2026-01-01'
  ),
  (
    'DOC-EXPIRED',
    'Expired vehicle document',
    'Vehicle document was expired at the time of inspection.',
    2000.00,
    DATE '2026-01-01'
  )
ON CONFLICT (code) DO UPDATE
SET
  fine_amount = EXCLUDED.fine_amount,
  fine_effective_from = EXCLUDED.fine_effective_from;

INSERT INTO
  challans (
    challan_number,
    vehicle_id,
    area_id,
    officer_id,
    LOCATION,
    issued_at,
    total_amount,
    payment_status
  )
SELECT
  DATA.number,
  v.id,
  a.id,
  u.id,
  DATA.location,
  DATA.issued_at::timestamptz,
  DATA.amount::NUMERIC,
  DATA.status
FROM
  (
    VALUES
      (
        'TARS-2026-009001',
        'KA09MN1001',
        'Mysuru Central',
        '0000000006',
        'Devaraja Market Junction',
        '2026-11-01T08:15:00Z',
        '1000.00',
        'unpaid'
      ),
      (
        'TARS-2026-009002',
        'KA09MN1002',
        'Mysuru Central',
        '0000000006',
        'Sayyaji Rao Road',
        '2026-11-03T12:20:00Z',
        '500.00',
        'paid'
      ),
      (
        'TARS-2026-009003',
        'KA09MN1001',
        'Mysuru Central',
        '0000000006',
        'KR Circle',
        '2026-11-08T17:40:00Z',
        '5000.00',
        'awaiting_confirmation'
      ),
      (
        'TARS-2026-009004',
        'KA09SN2001',
        'Mysuru East',
        '0000000007',
        'Hebbal Industrial Area',
        '2026-11-05T09:35:00Z',
        '2000.00',
        'unpaid'
      ),
      (
        'TARS-2026-009005',
        'KA09SN2001',
        'Mysuru East',
        '0000000007',
        'Hunsur Road',
        '2026-11-10T15:10:00Z',
        '1000.00',
        'paid'
      )
  ) AS DATA (
    number,
    registration,
    AREA,
    officer_mobile,
    LOCATION,
    issued_at,
    amount,
    status
  )
  JOIN vehicles v ON v.registration_number = DATA.registration
  JOIN areas a ON a.name = DATA.area
  JOIN users u ON u.mobile = DATA.officer_mobile
ON CONFLICT (challan_number) DO NOTHING;

INSERT INTO
  challan_violations (challan_id, violation_type_id, fine_snapshot)
SELECT
  c.id,
  vt.id,
  DATA.amount::NUMERIC
FROM
  (
    VALUES
      ('TARS-2026-009001', 'PARK-NO', '1000.00'),
      ('TARS-2026-009002', 'SEATBELT-NONE', '500.00'),
      ('TARS-2026-009003', 'PHONE-USE', '5000.00'),
      ('TARS-2026-009004', 'DOC-EXPIRED', '2000.00'),
      ('TARS-2026-009005', 'PARK-NO', '1000.00')
  ) AS DATA (number, code, amount)
  JOIN challans c ON c.challan_number = DATA.number
  JOIN violation_types vt ON vt.code = DATA.code
WHERE
  NOT EXISTS (
    SELECT
      1
    FROM
      challan_violations cv
    WHERE
      cv.challan_id = c.id
      AND cv.violation_type_id = vt.id
  );

INSERT INTO
  payments (challan_id, provider_reference, amount, status)
SELECT
  c.id,
  DATA.reference,
  DATA.amount::NUMERIC,
  DATA.status
FROM
  (
    VALUES
      (
        'TARS-2026-009002',
        'PAY-2026-DEMO-MYSURU-001',
        '500.00',
        'successful'
      ),
      (
        'TARS-2026-009003',
        'PAY-2026-DEMO-MYSURU-002',
        '5000.00',
        'awaiting_confirmation'
      ),
      (
        'TARS-2026-009005',
        'PAY-2026-DEMO-EAST-001',
        '1000.00',
        'successful'
      )
  ) AS DATA (number, reference, amount, status)
  JOIN challans c ON c.challan_number = DATA.number
ON CONFLICT (provider_reference) DO NOTHING;

INSERT INTO
  payment_events (payment_id, provider_event_id, status)
SELECT
  p.id,
  'EVT-' || p.provider_reference,
  p.status
FROM
  payments p
WHERE
  p.provider_reference IN (
    'PAY-2026-DEMO-MYSURU-001',
    'PAY-2026-DEMO-EAST-001'
  )
ON CONFLICT (provider_event_id) DO NOTHING;

INSERT INTO
  appeals (
    appeal_reference,
    owner_id,
    challan_id,
    reason,
    status
  )
SELECT
  DATA.reference,
  o.id,
  c.id,
  DATA.reason,
  DATA.status
FROM
  (
    VALUES
      (
        'APL-2026-009001',
        '9888800001',
        'TARS-2026-009001',
        'The vehicle was stopped briefly for an emergency passenger pickup and the sign was not visible.',
        'submitted'
      ),
      (
        'APL-2026-009002',
        '9888800002',
        'TARS-2026-009004',
        'The document renewal receipt was available at the station but was not considered during inspection.',
        'under_review'
      )
  ) AS DATA (reference, mobile, challan_number, reason, status)
  JOIN users o ON o.mobile = DATA.mobile
  JOIN challans c ON c.challan_number = DATA.challan_number
ON CONFLICT (appeal_reference) DO NOTHING;

INSERT INTO
  appeal_status_history (appeal_id, status, note)
SELECT
  a.id,
  a.status,
  CASE a.status
    WHEN 'under_review' THEN 'Appeal assigned to the Mysuru East manager.'
    ELSE 'Appeal received and awaiting manager review.'
  END
FROM
  appeals a
WHERE
  a.appeal_reference IN ('APL-2026-009001', 'APL-2026-009002')
  AND NOT EXISTS (
    SELECT
      1
    FROM
      appeal_status_history h
    WHERE
      h.appeal_id = a.id
      AND h.status = a.status
  );

INSERT INTO
  evidence_files (challan_id, file_name, mime_type, storage_key)
SELECT
  c.id,
  'mysuru-central-evidence.jpg',
  'image/jpeg',
  'demo/mysuru-central-evidence.jpg'
FROM
  challans c
WHERE
  c.challan_number = 'TARS-2026-009001'
ON CONFLICT (storage_key) DO NOTHING;

INSERT INTO
  appeal_evidence (appeal_id, evidence_file_id)
SELECT
  a.id,
  e.id
FROM
  appeals a
  CROSS JOIN evidence_files e
WHERE
  a.appeal_reference = 'APL-2026-009001'
  AND e.storage_key = 'demo/mysuru-central-evidence.jpg'
ON CONFLICT DO NOTHING;

INSERT INTO
  notifications (owner_id, title, message, TYPE, reference)
SELECT
  o.id,
  DATA.title,
  DATA.message,
  DATA.type,
  DATA.reference
FROM
  (
    VALUES
      (
        '9888800001',
        'New challan issued',
        'A new challan has been issued for KA09MN1001.',
        'challan',
        'TARS-2026-009001'
      ),
      (
        '9888800001',
        'Payment received',
        'Payment PAY-2026-DEMO-MYSURU-001 was recorded successfully.',
        'payment',
        'PAY-2026-DEMO-MYSURU-001'
      ),
      (
        '9888800002',
        'Appeal under review',
        'Appeal APL-2026-009002 is under review.',
        'appeal',
        'APL-2026-009002'
      )
  ) AS DATA (mobile, title, message, TYPE, reference)
  JOIN users o ON o.mobile = DATA.mobile
WHERE
  NOT EXISTS (
    SELECT
      1
    FROM
      notifications n
    WHERE
      n.owner_id = o.id
      AND n.reference = DATA.reference
      AND n.title = DATA.title
  );

INSERT INTO
  audit_logs (
    actor_id,
    ACTION,
    resource_type,
    resource_id,
    context
  )
SELECT
  u.id,
  DATA.action,
  DATA.resource_type,
  NULL,
  DATA.context::jsonb
FROM
  (
    VALUES
      (
        '0000000000',
        'DEMO_REFERENCE_DATA_LOADED',
        'seed',
        '{"scope":"development"}'
      ),
      (
        '0000000001',
        'POLICE_OFFICER_ASSIGNED',
        'officer_area_assignment',
        '{"area":"Mysuru Central"}'
      ),
      (
        '0000000003',
        'APPEAL_UNDER_REVIEW',
        'appeal',
        '{"area":"Mysuru East"}'
      )
  ) AS DATA (mobile, ACTION, resource_type, context)
  JOIN users u ON u.mobile = DATA.mobile
WHERE
  NOT EXISTS (
    SELECT
      1
    FROM
      audit_logs LOG
    WHERE
      LOG.actor_id = u.id
      AND LOG.action = DATA.action
  );

-- Demo uploads let owners and officers review the same document records.
INSERT INTO
  owner_document_uploads (
    owner_id,
    vehicle_id,
    document_type,
    document_number,
    valid_until,
    file_name,
    mime_type,
    content,
    byte_size
  )
SELECT
  ov.owner_id,
  vehicle.id,
  sample.document_type,
  sample.document_number,
  sample.valid_until,
  'demo-document.png',
  'image/png',
  decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pVkAAAAASUVORK5CYII=',
    'base64'
  ),
  octet_length(
    decode(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pVkAAAAASUVORK5CYII=',
      'base64'
    )
  )
FROM
  (
    VALUES
      (
        'KA01AB1234',
        'registration_certificate',
        'RC-KA01AB1234',
        DATE '2035-12-31'
      ),
      (
        'KA01AB1234',
        'insurance',
        'INS-KA01AB1234',
        DATE '2030-12-31'
      ),
      (
        'KA03CD5678',
        'insurance',
        'INS-KA03CD5678',
        DATE '2026-01-01'
      ),
      (
        'KA09MN1001',
        'pollution_certificate',
        'PUC-KA09MN1001',
        DATE '2030-12-31'
      )
  ) AS sample (
    registration,
    document_type,
    document_number,
    valid_until
  )
  JOIN vehicles vehicle ON vehicle.registration_number = sample.registration
  JOIN owner_vehicles ov ON ov.vehicle_id = vehicle.id
ON CONFLICT DO NOTHING;

COMMIT;
