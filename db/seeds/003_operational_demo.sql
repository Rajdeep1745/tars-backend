-- Operational reference data for local development. Apply after all migrations.
INSERT INTO
  violation_types (code, NAME, description, fine_amount, fine_effective_from)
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
  ) ON CONFLICT (code)
DO UPDATE SET
  fine_amount = EXCLUDED.fine_amount,
  fine_effective_from = EXCLUDED.fine_effective_from;

INSERT INTO
  officer_area_assignments (officer_id, area_id, manager_id, active_from)
SELECT
  officer.id,
  AREA.id,
  manager.id,
  CURRENT_DATE
FROM
  users officer
  CROSS JOIN areas AREA
  CROSS JOIN users manager
WHERE
  officer.email = 'officer@tars.local'
  AND manager.email = 'manager@tars.local'
  AND AREA.name = 'Bengaluru Central'
  AND NOT EXISTS (
    SELECT
      1
    FROM
      officer_area_assignments existing
    WHERE
      existing.officer_id = officer.id
      AND existing.active_to IS NULL
  );

UPDATE challans
SET
  officer_id = (
    SELECT
      id
    FROM
      users
    WHERE
      email = 'officer@tars.local'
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
