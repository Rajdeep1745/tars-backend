-- Operational reference data for local development. Apply after all migrations.
INSERT INTO violation_types (code, name, category, description) VALUES
  ('SIGNAL-RED', 'Red light violation', 'Signal compliance', 'Crossing a signal after it turns red.'),
  ('SPEED-OVER', 'Overspeeding', 'Road safety', 'Exceeding the posted speed limit.'),
  ('HELMET-NONE', 'Helmet not worn', 'Protective equipment', 'Rider or pillion passenger without an approved helmet.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO fine_rules (violation_type_id, amount, effective_from)
SELECT violation.id, data.amount, DATE '2026-01-01'
FROM (VALUES
  ('SIGNAL-RED', 1000.00::numeric),
  ('SPEED-OVER', 2000.00::numeric),
  ('HELMET-NONE', 500.00::numeric)
) AS data(code, amount)
JOIN violation_types violation ON violation.code = data.code
ON CONFLICT (violation_type_id, effective_from) DO NOTHING;

INSERT INTO officer_area_assignments (officer_id, area_id, manager_id, active_from)
SELECT officer.id, area.id, manager.id, CURRENT_DATE
FROM users officer
CROSS JOIN areas area
CROSS JOIN users manager
WHERE officer.email = 'officer@tars.local'
  AND manager.email = 'manager@tars.local'
  AND area.name = 'Bengaluru Central'
  AND NOT EXISTS (
    SELECT 1 FROM officer_area_assignments existing
    WHERE existing.officer_id = officer.id AND existing.active_to IS NULL
  );

UPDATE challans
SET officer_id = (SELECT id FROM users WHERE email = 'officer@tars.local'),
    location = COALESCE(location, 'Bengaluru Central')
WHERE officer_id IS NULL;

INSERT INTO challan_violations (challan_id, violation_type_id, fine_snapshot)
SELECT challan.id, violation.id, LEAST(challan.total_amount, rule.amount)
FROM challans challan
JOIN violation_types violation ON violation.code = 'SIGNAL-RED'
JOIN fine_rules rule ON rule.violation_type_id = violation.id AND rule.is_active
WHERE NOT EXISTS (
  SELECT 1 FROM challan_violations existing WHERE existing.challan_id = challan.id
);
