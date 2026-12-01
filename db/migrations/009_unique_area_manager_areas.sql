-- Apply after ending any duplicate open assignments for the same area.
-- The unique index preserves history and rejects new duplicate assignments.
CREATE UNIQUE INDEX IF NOT EXISTS area_manager_area_single_active_idx ON area_manager_assignments (area_id)
WHERE
  active_to IS NULL;
