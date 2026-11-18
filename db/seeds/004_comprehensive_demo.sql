-- DEVELOPMENT ONLY: run after migrations 001-003 and seeds 001-003.
-- This script is idempotent and adds isolated area, manager, officer and owner
-- records to exercise role and jurisdiction boundaries. Do not use in production.
INSERT INTO
  areas (NAME)
VALUES
  ('Mysuru Central'),
  ('Mysuru East'),
  ('Bengaluru West') ON CONFLICT (NAME)
DO NOTHING;

INSERT INTO
  users (email, password_hash, display_name)
VALUES
  (
    'manager.mysuru@tars.local',
    crypt ('Tars@2026', gen_salt ('bf')),
    'Meera Iyer'
  ),
  (
    'manager.east@tars.local',
    crypt ('Tars@2026', gen_salt ('bf')),
    'Rohan Das'
  ),
  (
    'officer.mysuru@tars.local',
    crypt ('Tars@2026', gen_salt ('bf')),
    'Inspector Kavya Rao'
  ),
  (
    'officer.east@tars.local',
    crypt ('Tars@2026', gen_salt ('bf')),
    'Inspector Nikhil Sen'
  ),
  ('owner.arun@tars.local', NULL, 'Arun Kumar'),
  ('owner.sneha@tars.local', NULL, 'Sneha Bose') ON CONFLICT (email)
DO
UPDATE
SET
  display_name = EXCLUDED.display_name,
  is_active = TRUE;

INSERT INTO
  user_roles (user_id, role_id)
SELECT
  u.id,
  r.id
FROM
  users u
  JOIN roles r ON (
    u.email IN (
      'manager.mysuru@tars.local',
      'manager.east@tars.local'
    )
    AND r.code = 'area_manager'
  )
  OR (
    u.email IN (
      'officer.mysuru@tars.local',
      'officer.east@tars.local'
    )
    AND r.code = 'police_officer'
  )
  OR (
    u.email IN ('owner.arun@tars.local', 'owner.sneha@tars.local')
    AND r.code = 'vehicle_owner'
  ) ON CONFLICT
DO NOTHING;

INSERT INTO
  area_manager_assignments (manager_id, area_id, active_from)
SELECT
  u.id,
  a.id,
  DATE '2026-01-01'
FROM
  users u
  JOIN areas a ON (
    u.email = 'manager.mysuru@tars.local'
    AND a.name = 'Mysuru Central'
  )
  OR (
    u.email = 'manager.east@tars.local'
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
      AND ama.active_to IS NULL
  );

INSERT INTO
  officer_area_assignments (officer_id, area_id, manager_id, active_from)
SELECT
  officer.id,
  AREA.id,
  manager.id,
  DATE '2026-01-01'
FROM
  users officer
  JOIN users manager ON (
    officer.email = 'officer.mysuru@tars.local'
    AND manager.email = 'manager.mysuru@tars.local'
  )
  OR (
    officer.email = 'officer.east@tars.local'
    AND manager.email = 'manager.east@tars.local'
  )
  JOIN areas AREA ON (
    officer.email = 'officer.mysuru@tars.local'
    AND AREA.name = 'Mysuru Central'
  )
  OR (
    officer.email = 'officer.east@tars.local'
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
      AND oa.active_to IS NULL
  );

INSERT INTO
  owners (user_id, mobile)
SELECT
  id,
  CASE email
    WHEN 'owner.arun@tars.local' THEN '9888800001'
    ELSE '9888800002'
  END
FROM
  users
WHERE
  email IN ('owner.arun@tars.local', 'owner.sneha@tars.local') ON CONFLICT (mobile)
DO
UPDATE
SET
  user_id = EXCLUDED.user_id;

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
  owners o
WHERE
  o.mobile IN ('9888800001', '9888800002') ON CONFLICT (licence_number)
DO NOTHING;

INSERT INTO
  vehicles (registration_number, make, model)
VALUES
  ('KA09MN1001', 'Mahindra', 'XUV300'),
  ('KA09MN1002', 'TVS', 'Ntorq'),
  ('KA09SN2001', 'Hyundai', 'i20') ON CONFLICT (registration_number)
DO NOTHING;

INSERT INTO
  owner_vehicles (owner_id, vehicle_id)
SELECT
  o.id,
  v.id
FROM
  owners o
  JOIN vehicles v ON (
    o.mobile = '9888800001'
    AND v.registration_number IN ('KA09MN1001', 'KA09MN1002')
  )
  OR (
    o.mobile = '9888800002'
    AND v.registration_number = 'KA09SN2001'
  ) ON CONFLICT
DO NOTHING;

INSERT INTO
  violation_types (code, NAME, description, fine_amount, fine_effective_from)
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
  ) ON CONFLICT (code)
DO UPDATE SET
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
        'officer.mysuru@tars.local',
        'Devaraja Market Junction',
        '2026-11-01T08:15:00Z',
        '1000.00',
        'unpaid'
      ),
      (
        'TARS-2026-009002',
        'KA09MN1002',
        'Mysuru Central',
        'officer.mysuru@tars.local',
        'Sayyaji Rao Road',
        '2026-11-03T12:20:00Z',
        '500.00',
        'paid'
      ),
      (
        'TARS-2026-009003',
        'KA09MN1001',
        'Mysuru Central',
        'officer.mysuru@tars.local',
        'KR Circle',
        '2026-11-08T17:40:00Z',
        '5000.00',
        'awaiting_confirmation'
      ),
      (
        'TARS-2026-009004',
        'KA09SN2001',
        'Mysuru East',
        'officer.east@tars.local',
        'Hebbal Industrial Area',
        '2026-11-05T09:35:00Z',
        '2000.00',
        'unpaid'
      ),
      (
        'TARS-2026-009005',
        'KA09SN2001',
        'Mysuru East',
        'officer.east@tars.local',
        'Hunsur Road',
        '2026-11-10T15:10:00Z',
        '1000.00',
        'paid'
      )
  ) AS DATA (
    number,
    registration,
    AREA,
    officer_email,
    LOCATION,
    issued_at,
    amount,
    status
  )
  JOIN vehicles v ON v.registration_number = DATA.registration
  JOIN areas a ON a.name = DATA.area
  JOIN users u ON u.email = DATA.officer_email ON CONFLICT (challan_number)
DO NOTHING;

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
  JOIN challans c ON c.challan_number = DATA.number ON CONFLICT (provider_reference)
DO NOTHING;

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
  ) ON CONFLICT (provider_event_id)
DO NOTHING;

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
  JOIN owners o ON o.mobile = DATA.mobile
  JOIN challans c ON c.challan_number = DATA.challan_number ON CONFLICT (appeal_reference)
DO NOTHING;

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
  c.challan_number = 'TARS-2026-009001' ON CONFLICT (storage_key)
DO NOTHING;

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
  AND e.storage_key = 'demo/mysuru-central-evidence.jpg' ON CONFLICT
DO NOTHING;

INSERT INTO
  notifications (
    owner_id,
    title,
    message,
    TYPE,
    reference
  )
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
  ) AS DATA (
    mobile,
    title,
    message,
    TYPE,
    reference
  )
  JOIN owners o ON o.mobile = DATA.mobile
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
        'admin@tars.local',
        'DEMO_REFERENCE_DATA_LOADED',
        'seed',
        '{"scope":"development"}'
      ),
      (
        'manager.mysuru@tars.local',
        'POLICE_OFFICER_ASSIGNED',
        'officer_area_assignment',
        '{"area":"Mysuru Central"}'
      ),
      (
        'manager.east@tars.local',
        'APPEAL_UNDER_REVIEW',
        'appeal',
        '{"area":"Mysuru East"}'
      )
  ) AS DATA (email, ACTION, resource_type, context)
  JOIN users u ON u.email = DATA.email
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
