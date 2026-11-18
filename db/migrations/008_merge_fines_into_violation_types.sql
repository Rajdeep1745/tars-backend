BEGIN;

ALTER TABLE violation_types
ADD COLUMN fine_amount NUMERIC(12, 2),
ADD COLUMN fine_effective_from DATE;

UPDATE violation_types violation
SET
  (fine_amount, fine_effective_from) = (
    SELECT
      rule.amount,
      rule.effective_from
    FROM
      fine_rules rule
    WHERE
      rule.violation_type_id = violation.id
    ORDER BY
      (rule.effective_from > CURRENT_DATE) DESC,
      CASE
        WHEN rule.effective_from > CURRENT_DATE THEN rule.effective_from
      END,
      rule.effective_from DESC
    LIMIT
      1
  );

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM violation_types
    WHERE fine_amount IS NULL OR fine_effective_from IS NULL
  ) THEN
    RAISE EXCEPTION 'Every violation type must have a fine before migration 008 can remove fine_rules.';
  END IF;
END
$$;

ALTER TABLE violation_types
ALTER COLUMN fine_amount SET NOT NULL,
ALTER COLUMN fine_effective_from SET NOT NULL,
ADD CONSTRAINT violation_types_fine_amount_positive CHECK (fine_amount > 0);

DROP TABLE fine_rules;

COMMIT;
