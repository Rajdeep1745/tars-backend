-- Run after 001 with the API stopped. Transactional and safe to rerun.
BEGIN;

LOCK TABLE violation_types,
challan_violations IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS scheduled_fine_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  violation_type_id UUID NOT NULL REFERENCES violation_types (id),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  effective_from DATE NOT NULL,
  created_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (violation_type_id, effective_from)
);

CREATE INDEX IF NOT EXISTS scheduled_fine_changes_due_idx ON scheduled_fine_changes (effective_from);

CREATE OR REPLACE FUNCTION apply_due_fine_changes (
  as_of DATE DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE change RECORD; previous RECORD;
BEGIN
  -- All pricing writes use this transaction lock, including concurrent API instances.
  PERFORM pg_advisory_xact_lock(847291, 1);
  FOR change IN SELECT * FROM scheduled_fine_changes WHERE effective_from <= as_of
    ORDER BY effective_from,violation_type_id FOR UPDATE
  LOOP
    SELECT fine_amount,fine_effective_from INTO previous FROM violation_types
      WHERE id=change.violation_type_id FOR UPDATE;
    UPDATE violation_types SET fine_amount=change.amount,
      fine_effective_from=change.effective_from,updated_at=NOW()
      WHERE id=change.violation_type_id;
    INSERT INTO audit_logs(actor_id,action,resource_type,resource_id,context)
      VALUES(change.created_by,'SCHEDULED_FINE_APPLIED','violation_type',change.violation_type_id,
        jsonb_build_object('previousAmount',previous.fine_amount,'previousEffectiveFrom',previous.fine_effective_from,
        'amount',change.amount,'effectiveFrom',change.effective_from,'scheduledChangeId',change.id));
    DELETE FROM scheduled_fine_changes WHERE id=change.id;
  END LOOP;
END $$;

-- Convert versioned data if migration 001 was previously applied.
DO $$ BEGIN
  IF to_regclass('violation_fine_rates') IS NOT NULL THEN
    INSERT INTO scheduled_fine_changes(id,violation_type_id,amount,effective_from,created_by,created_at)
      SELECT id,violation_type_id,amount,effective_from,created_by,created_at FROM violation_fine_rates
      WHERE effective_from > (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
      ON CONFLICT (violation_type_id,effective_from) DO NOTHING;
    UPDATE violation_types v SET fine_amount=r.amount,fine_effective_from=r.effective_from
      FROM (SELECT DISTINCT ON (violation_type_id) violation_type_id,amount,effective_from
        FROM violation_fine_rates WHERE effective_from <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
        ORDER BY violation_type_id,effective_from DESC) r WHERE v.id=r.violation_type_id;
    -- Preserve the outgoing rate history before removing the versioned model.
    INSERT INTO audit_logs(action,resource_type,resource_id,context)
      SELECT 'FINE_RATE_ARCHIVED','violation_type',violation_type_id,to_jsonb(r) FROM violation_fine_rates r;
  END IF;
END $$;

DROP TRIGGER IF EXISTS initialize_violation_fine_rate ON violation_types;

DROP FUNCTION IF EXISTS initialize_violation_fine_rate ();

ALTER TABLE challan_violations
DROP CONSTRAINT IF EXISTS challan_violation_rate_fk;

ALTER TABLE challan_violations
DROP COLUMN IF EXISTS fine_rate_id;

DROP TABLE IF EXISTS violation_fine_rates;

SELECT
  apply_due_fine_changes ();

COMMIT;
