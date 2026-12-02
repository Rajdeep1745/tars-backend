-- Officer jurisdiction follows the manager's one area assignment.
-- Apply after migration 015. Archive stale rows before dropping their old area and end date.
BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM officer_area_assignments oa
    LEFT JOIN area_manager_assignments ma ON ma.manager_id = oa.manager_id
    WHERE ma.id IS NULL OR ma.area_id <> oa.area_id OR oa.active_to IS NOT NULL
  ) THEN
    CREATE TABLE officer_assignment_orphans_016 AS
      SELECT oa.*, CURRENT_TIMESTAMP AS archived_at
      FROM officer_area_assignments oa
      LEFT JOIN area_manager_assignments ma ON ma.manager_id = oa.manager_id
      WHERE ma.id IS NULL OR ma.area_id <> oa.area_id OR oa.active_to IS NOT NULL;

    DELETE FROM officer_area_assignments oa
      WHERE EXISTS (SELECT 1 FROM officer_assignment_orphans_016 archived WHERE archived.id = oa.id);
  END IF;
END $$;

DROP INDEX IF EXISTS officer_assignment_active_idx;

DROP INDEX IF EXISTS officer_assignment_area_idx;

ALTER TABLE officer_area_assignments
DROP COLUMN area_id,
DROP COLUMN active_to;

CREATE UNIQUE INDEX officer_assignment_unique_officer_idx ON officer_area_assignments (officer_id);

CREATE INDEX officer_assignment_manager_idx ON officer_area_assignments (manager_id, active_from DESC);

COMMIT;
