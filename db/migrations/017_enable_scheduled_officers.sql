-- Keep scheduled officer accounts enabled; access still begins on the start date.
-- Apply after migration 016 to align existing rows with new assignment behavior.
BEGIN;

UPDATE users u
SET
  officer_enabled = TRUE,
  updated_at = now()
FROM
  officer_area_assignments oa
WHERE
  oa.officer_id = u.id
  AND u.role = 'police_officer'
  AND oa.active_from > CURRENT_DATE
  AND NOT u.officer_enabled;

COMMIT;
