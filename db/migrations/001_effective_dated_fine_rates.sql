-- Apply to the existing database with the API stopped, before deploying the new backend.
BEGIN;

LOCK TABLE violation_types,
challan_violations IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS violation_fine_rates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  violation_type_id UUID NOT NULL REFERENCES violation_types (id),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  effective_from DATE NOT NULL,
  created_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (violation_type_id, effective_from),
  UNIQUE (id, violation_type_id)
);

-- Preserve the known configured rate; historical challan amounts are untouched.
INSERT INTO
  violation_fine_rates (violation_type_id, amount, effective_from)
SELECT
  id,
  fine_amount,
  fine_effective_from
FROM
  violation_types
ON CONFLICT (violation_type_id, effective_from) DO NOTHING;

ALTER TABLE challan_violations
ADD COLUMN IF NOT EXISTS fine_rate_id UUID;

-- Existing challans intentionally have no inferred rate link: prior rate history
-- may have been overwritten. Their fine_snapshot remains authoritative.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='challan_violation_rate_fk') THEN
    ALTER TABLE challan_violations ADD CONSTRAINT challan_violation_rate_fk
      FOREIGN KEY (fine_rate_id, violation_type_id)
      REFERENCES violation_fine_rates(id, violation_type_id);
  END IF;
END $$;

-- Keep inserts from the development seed compatible with the versioned model.
CREATE OR REPLACE FUNCTION initialize_violation_fine_rate () RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  INSERT INTO violation_fine_rates (violation_type_id, amount, effective_from)
  VALUES (NEW.id, NEW.fine_amount, NEW.fine_effective_from);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS initialize_violation_fine_rate ON violation_types;

CREATE TRIGGER initialize_violation_fine_rate
AFTER INSERT ON violation_types FOR EACH ROW
EXECUTE FUNCTION initialize_violation_fine_rate ();

COMMIT;
