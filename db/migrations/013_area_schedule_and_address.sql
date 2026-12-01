-- Current manager assignments are unique rows; status follows active_from.
ALTER TABLE areas
ADD COLUMN address TEXT NOT NULL DEFAULT '';

DROP INDEX IF EXISTS area_manager_single_active_idx;

DROP INDEX IF EXISTS area_manager_area_single_active_idx;

ALTER TABLE area_manager_assignments
DROP CONSTRAINT IF EXISTS area_manager_assignment_current_check;

ALTER TABLE area_manager_assignments
DROP COLUMN active_to;

CREATE UNIQUE INDEX area_manager_single_active_idx ON area_manager_assignments (manager_id);

CREATE UNIQUE INDEX area_manager_area_single_active_idx ON area_manager_assignments (area_id);
