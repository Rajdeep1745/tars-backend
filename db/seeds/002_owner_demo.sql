-- Development vehicle-owner account used by the simulated OTP flow.
INSERT INTO
  users (email, display_name)
VALUES
  ('priya.nair@tars.local', 'Priya Nair') ON CONFLICT (email)
DO
UPDATE
SET
  display_name = EXCLUDED.display_name;

INSERT INTO
  user_roles (user_id, role_id)
SELECT
  u.id,
  r.id
FROM
  users u
  CROSS JOIN roles r
WHERE
  u.email = 'priya.nair@tars.local'
  AND r.code = 'vehicle_owner' ON CONFLICT
DO NOTHING;

INSERT INTO
  owners (user_id, mobile)
SELECT
  id,
  '9876543210'
FROM
  users
WHERE
  email = 'priya.nair@tars.local' ON CONFLICT (mobile)
DO
UPDATE
SET
  user_id = EXCLUDED.user_id;

INSERT INTO
  driver_licences (owner_id, licence_number)
SELECT
  o.id,
  'KA01 20210001234'
FROM
  owners o
WHERE
  o.mobile = '9876543210' ON CONFLICT (licence_number)
DO NOTHING;

INSERT INTO
  vehicles (registration_number, make, model)
VALUES
  ('KA01AB1234', 'Tata Nexon', 'SUV'),
  ('KA03CD5678', 'Honda City', 'Sedan') ON CONFLICT (registration_number)
DO NOTHING;

INSERT INTO
  owner_vehicles (owner_id, vehicle_id)
SELECT
  o.id,
  v.id
FROM
  owners o
  CROSS JOIN vehicles v
WHERE
  o.mobile = '9876543210'
  AND v.registration_number IN ('KA01AB1234', 'KA03CD5678') ON CONFLICT
DO NOTHING;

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
  AND a.name = 'Bengaluru Central' ON CONFLICT (challan_number)
DO NOTHING;

-- Additional areas give the administration portal a realistic jurisdiction list.
INSERT INTO
  areas (NAME)
VALUES
  ('Bengaluru East'),
  ('Bengaluru South'),
  ('Bengaluru North') ON CONFLICT (NAME)
DO NOTHING;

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
  JOIN areas a ON a.name = 'Bengaluru Central' ON CONFLICT (challan_number)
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
  'APL-2026-000002',
  o.id,
  c.id,
  'The road signage was obscured by temporary construction works.',
  'under_review'
FROM
  owners o
  JOIN challans c ON c.challan_number = 'TARS-2026-000185'
WHERE
  o.mobile = '9876543210' ON CONFLICT (appeal_reference)
DO NOTHING;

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
  owners o
  JOIN challans c ON c.challan_number = 'TARS-2026-000186'
WHERE
  o.mobile = '9876543210' ON CONFLICT (appeal_reference)
DO NOTHING;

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