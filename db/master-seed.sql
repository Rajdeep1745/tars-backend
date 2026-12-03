-- Development data for a fresh database created by pgadmin-setup.sql.
-- Safe to rerun: stable identities and references prevent duplicate rows.
BEGIN;

INSERT INTO
  areas (name, address)
VALUES
  ('Bengaluru Central', 'MG Road, Bengaluru'),
  ('Bengaluru East', 'Indiranagar, Bengaluru'),
  ('Bengaluru South', 'Jayanagar, Bengaluru')
ON CONFLICT (name) DO NOTHING;

INSERT INTO
  users (mobile, role, display_name)
VALUES
  ('0000000004', 'area_manager', 'Vikram Menon'),
  ('0000000006', 'area_manager', 'Meera Iyer'),
  ('0000000007', 'area_manager', 'Rohan Das'),
  (
    '0000000005',
    'police_officer',
    'Inspector Arjun Shah'
  ),
  (
    '0000000008',
    'police_officer',
    'Inspector Kavya Rao'
  ),
  (
    '0000000009',
    'police_officer',
    'Inspector Nikhil Sen'
  ),
  (
    '0000000010',
    'police_officer',
    'Inspector Sana Khan'
  ),
  (
    '0000000011',
    'police_officer',
    'Inspector Dev Patel'
  ),
  ('9876543210', 'vehicle_owner', 'Priya Nair'),
  ('9888800001', 'vehicle_owner', 'Arun Kumar')
ON CONFLICT (mobile) DO NOTHING;

INSERT INTO
  area_manager_assignments (manager_id, area_id, active_from)
SELECT
  u.id,
  a.id,
  CURRENT_DATE
FROM
  (
    VALUES
      ('0000000004', 'Bengaluru Central'),
      ('0000000006', 'Bengaluru East'),
      ('0000000007', 'Bengaluru South')
  ) AS sample (mobile, area_name)
  JOIN users u ON u.mobile = sample.mobile
  JOIN areas a ON a.name = sample.area_name
ON CONFLICT DO NOTHING;

-- Arjun is the only assigned officer; the other four remain assignable.
INSERT INTO
  officer_area_assignments (officer_id, area_id, active_from)
SELECT
  u.id,
  a.id,
  CURRENT_DATE
FROM
  users u
  CROSS JOIN areas a
WHERE
  u.mobile = '0000000005'
  AND a.name = 'Bengaluru Central'
ON CONFLICT (officer_id) DO NOTHING;

INSERT INTO
  driver_licences (owner_id, licence_number, expires_at)
SELECT
  u.id,
  sample.licence,
  CURRENT_DATE + INTERVAL '5 years'
FROM
  (
    VALUES
      ('9876543210', 'KA01 20210001234'),
      ('9888800001', 'KA01 20220005678')
  ) AS sample (mobile, licence)
  JOIN users u ON u.mobile = sample.mobile
ON CONFLICT (licence_number) DO NOTHING;

INSERT INTO
  vehicles (owner_id, registration_number, make, model)
SELECT
  u.id,
  sample.registration,
  sample.make,
  sample.model
FROM
  (
    VALUES
      ('9876543210', 'KA01AB1234', 'Tata', 'Nexon'),
      ('9888800001', 'KA03CD5678', 'Honda', 'City')
  ) AS sample (mobile, registration, make, model)
  JOIN users u ON u.mobile = sample.mobile
ON CONFLICT (registration_number) DO NOTHING;

INSERT INTO
  violation_types (
    code,
    name,
    description,
    fine_amount,
    fine_effective_from
  )
VALUES
  (
    'SPEED-OVER',
    'Overspeeding',
    'Driving above the posted speed limit.',
    1500,
    CURRENT_DATE - 30
  ),
  (
    'PARK-NO',
    'No parking',
    'Parking in a restricted zone.',
    1000,
    CURRENT_DATE - 30
  ),
  (
    'SEATBELT-NONE',
    'Seat belt not worn',
    'Driving without a seat belt.',
    500,
    CURRENT_DATE - 30
  ),
  (
    'PHONE-USE',
    'Phone use while driving',
    'Using a phone while driving.',
    2000,
    CURRENT_DATE - 30
  ),
  (
    'DOC-EXPIRED',
    'Expired document',
    'Driving with an expired vehicle document.',
    2000,
    CURRENT_DATE - 30
  )
ON CONFLICT (code) DO NOTHING;

-- The image bytes make document and evidence preview routes usable.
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
  v.owner_id,
  CASE
    WHEN sample.document_type = 'driving_licence' THEN NULL
    ELSE v.id
  END,
  sample.document_type,
  sample.document_number,
  sample.valid_until,
  'sample-document.png',
  'image/png',
  image.content,
  octet_length(image.content)
FROM
  (
    VALUES
      (
        'KA01AB1234',
        'driving_licence',
        'KA01 20210001234',
        CURRENT_DATE + 1825
      ),
      (
        'KA01AB1234',
        'registration_certificate',
        'RC-KA01AB1234',
        CURRENT_DATE + 1825
      ),
      (
        'KA01AB1234',
        'insurance',
        'INS-KA01AB1234',
        CURRENT_DATE + 365
      ),
      (
        'KA03CD5678',
        'driving_licence',
        'KA01 20220005678',
        CURRENT_DATE + 1825
      ),
      (
        'KA03CD5678',
        'registration_certificate',
        'RC-KA03CD5678',
        CURRENT_DATE + 1825
      ),
      (
        'KA03CD5678',
        'pollution_certificate',
        'PUC-KA03CD5678',
        CURRENT_DATE - 1
      )
  ) AS sample (
    registration,
    document_type,
    document_number,
    valid_until
  )
  JOIN vehicles v ON v.registration_number = sample.registration
  CROSS JOIN (
    SELECT
      decode(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pVkAAAAASUVORK5CYII=',
        'base64'
      ) AS content
  ) image
ON CONFLICT DO NOTHING;

INSERT INTO
  document_verifications (document_id, officer_id, outcome, note)
SELECT
  d.id,
  o.id,
  'issue_found',
  'Pollution certificate has expired.'
FROM
  owner_document_uploads d
  JOIN vehicles v ON v.id = d.vehicle_id
  CROSS JOIN users o
WHERE
  v.registration_number = 'KA03CD5678'
  AND d.document_type = 'pollution_certificate'
  AND o.mobile = '0000000005'
ON CONFLICT (document_id) DO NOTHING;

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
  v.id,
  o.id,
  sample.location,
  NOW() - sample.days_ago * INTERVAL '1 day',
  vt.fine_amount,
  sample.payment_status
FROM
  (
    VALUES
      (
        'TARS-DEMO-001',
        'KA01AB1234',
        'SPEED-OVER',
        'MG Road',
        5,
        'unpaid'
      ),
      (
        'TARS-DEMO-002',
        'KA01AB1234',
        'PARK-NO',
        'Brigade Road',
        12,
        'paid'
      ),
      (
        'TARS-DEMO-003',
        'KA03CD5678',
        'DOC-EXPIRED',
        'Church Street',
        3,
        'unpaid'
      ),
      (
        'TARS-DEMO-004',
        'KA03CD5678',
        'SEATBELT-NONE',
        'Richmond Road',
        8,
        'unpaid'
      )
  ) AS sample (
    number,
    registration,
    code,
    location,
    days_ago,
    payment_status
  )
  JOIN vehicles v ON v.registration_number = sample.registration
  JOIN violation_types vt ON vt.code = sample.code
  CROSS JOIN users o
WHERE
  o.mobile = '0000000005'
ON CONFLICT (challan_number) DO NOTHING;

INSERT INTO
  challan_jurisdictions (challan_id, area_id)
SELECT
  c.id,
  a.id
FROM
  challans c
  CROSS JOIN areas a
WHERE
  c.challan_number LIKE 'TARS-DEMO-%'
  AND a.name = 'Bengaluru Central'
ON CONFLICT (challan_id) DO NOTHING;

INSERT INTO
  challan_violations (challan_id, violation_type_id, fine_snapshot)
SELECT
  c.id,
  vt.id,
  vt.fine_amount
FROM
  (
    VALUES
      ('TARS-DEMO-001', 'SPEED-OVER'),
      ('TARS-DEMO-002', 'PARK-NO'),
      ('TARS-DEMO-003', 'DOC-EXPIRED'),
      ('TARS-DEMO-004', 'SEATBELT-NONE')
  ) AS sample (number, code)
  JOIN challans c ON c.challan_number = sample.number
  JOIN violation_types vt ON vt.code = sample.code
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
  payments (challan_id, amount)
SELECT
  c.id,
  c.total_amount
FROM
  challans c
WHERE
  c.challan_number = 'TARS-DEMO-002'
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
  sample.reference,
  v.owner_id,
  c.id,
  sample.reason,
  sample.status
FROM
  (
    VALUES
      (
        'APL-DEMO-001',
        'TARS-DEMO-001',
        'The speed sign was obscured.',
        'submitted'
      ),
      (
        'APL-DEMO-002',
        'TARS-DEMO-003',
        'The renewed certificate was available during inspection.',
        'under_review'
      ),
      (
        'APL-DEMO-003',
        'TARS-DEMO-004',
        'The passenger had removed the belt after stopping.',
        'rejected'
      )
  ) AS sample (reference, number, reason, status)
  JOIN challans c ON c.challan_number = sample.number
  JOIN vehicles v ON v.id = c.vehicle_id
ON CONFLICT (appeal_reference) DO NOTHING;

INSERT INTO
  appeal_status_history (appeal_id, status, note)
SELECT
  a.id,
  a.status,
  'Sample appeal status.'
FROM
  appeals a
WHERE
  a.appeal_reference LIKE 'APL-DEMO-%'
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
  evidence_files (
    challan_id,
    file_name,
    mime_type,
    storage_key,
    content,
    byte_size
  )
SELECT
  c.id,
  'sample-evidence.png',
  'image/png',
  'demo/' || c.challan_number || '.png',
  image.content,
  octet_length(image.content)
FROM
  challans c
  CROSS JOIN (
    SELECT
      decode(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pVkAAAAASUVORK5CYII=',
        'base64'
      ) AS content
  ) image
WHERE
  c.challan_number IN ('TARS-DEMO-001', 'TARS-DEMO-003')
ON CONFLICT (storage_key) DO NOTHING;

INSERT INTO
  appeal_evidence (appeal_id, evidence_file_id)
SELECT
  a.id,
  e.id
FROM
  appeals a
  JOIN challans c ON c.id = a.challan_id
  JOIN evidence_files e ON e.challan_id = c.id
WHERE
  a.appeal_reference IN ('APL-DEMO-001', 'APL-DEMO-002')
ON CONFLICT DO NOTHING;

INSERT INTO
  notifications (owner_id, title, message, type, reference)
SELECT
  v.owner_id,
  'New e-challan issued',
  'A sample e-challan is ready to review.',
  'challan',
  c.challan_number
FROM
  challans c
  JOIN vehicles v ON v.id = c.vehicle_id
WHERE
  c.challan_number LIKE 'TARS-DEMO-%'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      notifications n
    WHERE
      n.owner_id = v.owner_id
      AND n.reference = c.challan_number
  );

INSERT INTO
  audit_logs (actor_id, action, resource_type, context)
SELECT
  u.id,
  'DEMO_SEED_LOADED',
  'seed',
  '{"scope":"development"}'::jsonb
FROM
  users u
WHERE
  u.mobile = '0000000000'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      audit_logs l
    WHERE
      l.actor_id = u.id
      AND l.action = 'DEMO_SEED_LOADED'
  );

COMMIT;
