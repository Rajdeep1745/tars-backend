-- DEVELOPMENT ONLY. Apply after the current schema and sample owner vehicles.
-- Repeatable appeal examples for one manager's Demo North Ward.
BEGIN;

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
  'unpaid'
FROM
  (
    VALUES
      (
        'TARS-DEMO-APPEAL-001',
        'KA09MN1001',
        'North Ward Market',
        4,
        750.00
      ),
      (
        'TARS-DEMO-APPEAL-002',
        'KA09MN1002',
        'Station Road',
        9,
        1000.00
      ),
      (
        'TARS-DEMO-APPEAL-003',
        'KA09MN1001',
        'Civic Road',
        16,
        500.00
      ),
      (
        'TARS-DEMO-APPEAL-004',
        'KA09MN1002',
        'North Ward Junction',
        23,
        1200.00
      )
  ) AS sample (number, registration, location, days_ago, amount)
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
  challan.challan_number LIKE 'TARS-DEMO-APPEAL-%'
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
      ('TARS-DEMO-APPEAL-001', 'PARK-NO', 750.00),
      ('TARS-DEMO-APPEAL-002', 'PARK-NO', 1000.00),
      ('TARS-DEMO-APPEAL-003', 'SEATBELT-NONE', 500.00),
      ('TARS-DEMO-APPEAL-004', 'PARK-NO', 1200.00)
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
  appeals (
    appeal_reference,
    owner_id,
    challan_id,
    reason,
    status,
    submitted_at,
    updated_at
  )
SELECT
  sample.reference,
  vehicle.owner_id,
  challan.id,
  sample.reason,
  sample.status,
  challan.issued_at + INTERVAL '1 day',
  CURRENT_TIMESTAMP - sample.updated_days_ago * INTERVAL '1 day'
FROM
  (
    VALUES
      (
        'APL-DEMO-STAGE-001',
        'TARS-DEMO-APPEAL-001',
        'The parking sign was obscured by temporary road work.',
        'submitted',
        3
      ),
      (
        'APL-DEMO-STAGE-002',
        'TARS-DEMO-APPEAL-002',
        'The vehicle was stopped under an officer instruction.',
        'under_review',
        6
      ),
      (
        'APL-DEMO-STAGE-003',
        'TARS-DEMO-APPEAL-003',
        'The photograph shows a different registration number.',
        'approved',
        10
      ),
      (
        'APL-DEMO-STAGE-004',
        'TARS-DEMO-APPEAL-004',
        'The restriction was not visible at the junction.',
        'rejected',
        17
      )
  ) AS sample (
    reference,
    number,
    reason,
    status,
    updated_days_ago
  )
  JOIN challans challan ON challan.challan_number = sample.number
  JOIN vehicles vehicle ON vehicle.id = challan.vehicle_id
ON CONFLICT (appeal_reference) DO NOTHING;

INSERT INTO
  appeal_status_history (appeal_id, status, note, created_at)
SELECT
  appeal.id,
  stage.status,
  stage.note,
  CURRENT_TIMESTAMP - stage.days_ago * INTERVAL '1 day'
FROM
  (
    VALUES
      (
        'APL-DEMO-STAGE-001',
        'submitted',
        'Appeal received for review.',
        2
      ),
      (
        'APL-DEMO-STAGE-002',
        'submitted',
        'Appeal received for review.',
        8
      ),
      (
        'APL-DEMO-STAGE-002',
        'under_review',
        'Checking the officer instruction.',
        6
      ),
      (
        'APL-DEMO-STAGE-003',
        'submitted',
        'Appeal received for review.',
        15
      ),
      (
        'APL-DEMO-STAGE-003',
        'under_review',
        'Checking the submitted photograph.',
        13
      ),
      (
        'APL-DEMO-STAGE-003',
        'approved',
        'Registration mismatch confirmed.',
        10
      ),
      (
        'APL-DEMO-STAGE-004',
        'submitted',
        'Appeal received for review.',
        22
      ),
      (
        'APL-DEMO-STAGE-004',
        'under_review',
        'Checking the junction signage.',
        19
      ),
      (
        'APL-DEMO-STAGE-004',
        'rejected',
        'Signage was visible in the evidence.',
        17
      )
  ) AS stage (reference, status, note, days_ago)
  JOIN appeals appeal ON appeal.appeal_reference = stage.reference
WHERE
  NOT EXISTS (
    SELECT
      1
    FROM
      appeal_status_history existing
    WHERE
      existing.appeal_id = appeal.id
      AND existing.status = stage.status
      AND existing.note = stage.note
  );

-- A small blue road-scene PNG exercises the manager's protected evidence preview.
INSERT INTO
  evidence_files (
    file_name,
    mime_type,
    storage_key,
    content,
    byte_size
  )
SELECT
  'demo-road-scene.png',
  'image/png',
  'demo/appeal-stage-001.png',
  decode(
    'iVBORw0KGgoAAAANSUhEUgAAAPAAAACHCAIAAACnEEO8AAABwklEQVR42u3duw2DQBBAQSQiF+CEDgjcBC24EXqhN8cWLThzYnrY47NaD3r56o4JOCRE9/58pTJ1tkBAS0BLQEtAC2gJaAloCWgJaAEtAS0BLQEtAS2gJaAloCWgJaAFtAS0BLQEtAS0gJaAloCWgJaAFtAS0BLQEtAS0AJaAloCWgJaQEtAS0BLQEtAC2gJaAloCWgJaAEtAS0BLQEtAS2gJaBTdHtMCgQ00EADnQb08lrLBzTQQAMNNNBAAw000EADDTTQQAMNNNBAA50A9P05FwvoGOgadx9ooIEGGui0oH/lLqBjoGvcfaCBBhpooIEGGugzQDsUAu0tB9BAAw000EADDTTQPhCMBDTQQAMNNNBAAw000AIaaKCBBhpooIEGGmiggQZaQAMNNNBAAw000EADDTTQQAtooIEGGmiggQYaaKAbQffD2FIGgvsuAWiggQYaaKCBBhpooIEGGmiggQYaaKCvr1GDJQANtCUATQPQQOtvA1pAS0BLZ4AO/50lPNJEE4+bCLSJQNt6E9OC9tQlh0IJaAloCWgBLQEtAS0BLQEtoCWgJaAloCWgBbQEtAS0BLQEtICWgJaAlvZpA3++ezHOCDVLAAAAAElFTkSuQmCC',
    'base64'
  ),
  507
WHERE
  EXISTS (
    SELECT
      1
    FROM
      appeals
    WHERE
      appeal_reference = 'APL-DEMO-STAGE-001'
  )
  AND NOT EXISTS (
    SELECT
      1
    FROM
      evidence_files
    WHERE
      storage_key = 'demo/appeal-stage-001.png'
  );

INSERT INTO
  appeal_evidence (appeal_id, evidence_file_id)
SELECT
  appeal.id,
  file.id
FROM
  appeals appeal
  CROSS JOIN evidence_files file
WHERE
  appeal.appeal_reference = 'APL-DEMO-STAGE-001'
  AND file.storage_key = 'demo/appeal-stage-001.png'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      appeal_evidence existing
    WHERE
      existing.appeal_id = appeal.id
      AND existing.evidence_file_id = file.id
  );

COMMIT;
