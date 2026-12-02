-- DEVELOPMENT ONLY. Run on the current schema to add repeatable manager cases.
-- This seed does not change existing managers, areas, or assignments.
BEGIN;

INSERT INTO
  areas (name, address, is_active)
VALUES
  (
    'Demo North Ward',
    '12 Civic Road, Demo North',
    TRUE
  ),
  (
    'Demo South Ward',
    '28 Market Street, Demo South',
    TRUE
  ),
  (
    'Demo Reserve Ward',
    '4 Station Road, Demo Reserve',
    TRUE
  )
ON CONFLICT (name) DO NOTHING;

INSERT INTO
  users (mobile, role, display_name)
VALUES
  ('0000000011', 'area_manager', 'Aditi Nair'),
  ('0000000012', 'area_manager', 'Dev Patel'),
  ('0000000013', 'area_manager', 'Sara Khan'),
  (
    '0000000014',
    'police_officer',
    'Inspector Leena Thomas'
  ),
  (
    '0000000015',
    'police_officer',
    'Inspector Omar Ali'
  )
ON CONFLICT (mobile) DO NOTHING;

-- Active manager with an officer, scheduled manager, and unassigned manager.
INSERT INTO
  area_manager_assignments (manager_id, area_id, active_from)
SELECT
  u.id,
  a.id,
  CURRENT_DATE - 14
FROM
  users u
  CROSS JOIN areas a
WHERE
  u.mobile = '0000000011'
  AND a.name = 'Demo North Ward'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      area_manager_assignments x
    WHERE
      x.manager_id = u.id
      OR x.area_id = a.id
  );

INSERT INTO
  area_manager_assignments (manager_id, area_id, active_from)
SELECT
  u.id,
  a.id,
  CURRENT_DATE + 30
FROM
  users u
  CROSS JOIN areas a
WHERE
  u.mobile = '0000000012'
  AND a.name = 'Demo South Ward'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      area_manager_assignments x
    WHERE
      x.manager_id = u.id
      OR x.area_id = a.id
  );

INSERT INTO
  officer_area_assignments (officer_id, area_id, active_from)
SELECT
  officer.id,
  area.id,
  CURRENT_DATE - 7
FROM
  users officer
  CROSS JOIN users manager
  CROSS JOIN areas area
WHERE
  officer.mobile = '0000000014'
  AND manager.mobile = '0000000011'
  AND area.name = 'Demo North Ward'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      officer_area_assignments x
    WHERE
      x.officer_id = officer.id
  );

-- Inspector Omar Ali remains unassigned so the Assignments form has a candidate.
-- Demo Reserve Ward remains available for area reassignment.
INSERT INTO
  challans (
    challan_number,
    vehicle_id,
    officer_id,
    location,
    issued_at,
    total_amount,
    payment_status
  )
SELECT
  sample.number,
  vehicle.id,
  officer.id,
  sample.location,
  CURRENT_TIMESTAMP - sample.days_ago * INTERVAL '1 day',
  sample.amount,
  sample.payment_status
FROM
  (
    VALUES
      (
        'TARS-DEMO-NORTH-001',
        'KA09MN1001',
        'North Ward Junction',
        3,
        1000.00,
        'unpaid'
      ),
      (
        'TARS-DEMO-NORTH-002',
        'KA09MN1002',
        'Civic Road Crossing',
        8,
        500.00,
        'paid'
      )
  ) AS sample (
    number,
    registration,
    location,
    days_ago,
    amount,
    payment_status
  )
  JOIN vehicles vehicle ON vehicle.registration_number = sample.registration
  JOIN areas area ON area.name = 'Demo North Ward'
  JOIN users officer ON officer.mobile = '0000000014'
ON CONFLICT (challan_number) DO NOTHING;

INSERT INTO
  challan_jurisdictions (challan_id, area_id)
SELECT
  challan.id,
  area.id
FROM
  challans challan
  JOIN areas area ON area.name = 'Demo North Ward'
WHERE
  challan.challan_number IN ('TARS-DEMO-NORTH-001', 'TARS-DEMO-NORTH-002')
ON CONFLICT (challan_id) DO NOTHING;

INSERT INTO
  challan_violations (challan_id, violation_type_id, fine_snapshot)
SELECT
  challan.id,
  violation.id,
  sample.amount
FROM
  (
    VALUES
      ('TARS-DEMO-NORTH-001', 'PARK-NO', 1000.00),
      ('TARS-DEMO-NORTH-002', 'SEATBELT-NONE', 500.00)
  ) AS sample (number, code, amount)
  JOIN challans challan ON challan.challan_number = sample.number
  JOIN violation_types violation ON violation.code = sample.code
WHERE
  NOT EXISTS (
    SELECT
      1
    FROM
      challan_violations existing
    WHERE
      existing.challan_id = challan.id
      AND existing.violation_type_id = violation.id
  );

INSERT INTO
  payments (challan_id, amount)
SELECT
  challan.id,
  500.00
FROM
  challans challan
WHERE
  challan.challan_number = 'TARS-DEMO-NORTH-002'
ON CONFLICT (challan_id) DO NOTHING;

INSERT INTO
  appeals (
    appeal_reference,
    owner_id,
    challan_id,
    reason,
    status
  )
SELECT
  'APL-DEMO-NORTH-001',
  vehicle.owner_id,
  challan.id,
  'The temporary parking restriction was not visible from the approach road.',
  'submitted'
FROM
  challans challan
  JOIN vehicles vehicle ON vehicle.id = challan.vehicle_id
WHERE
  challan.challan_number = 'TARS-DEMO-NORTH-001'
ON CONFLICT DO NOTHING;

INSERT INTO
  appeal_status_history (appeal_id, status, note)
SELECT
  appeal.id,
  'submitted',
  'Appeal received and awaiting manager review.'
FROM
  appeals appeal
WHERE
  appeal.appeal_reference = 'APL-DEMO-NORTH-001'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      appeal_status_history existing
    WHERE
      existing.appeal_id = appeal.id
  );

COMMIT;
