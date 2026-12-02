-- Consolidate current relationships while preserving historical jurisdiction and retired records.
BEGIN;

CREATE TABLE IF NOT EXISTS retired_operational_records (
  source_table TEXT NOT NULL,
  legacy_id UUID NOT NULL,
  record JSONB NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (source_table, legacy_id)
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM vehicles v LEFT JOIN owner_vehicles ov ON ov.vehicle_id=v.id WHERE ov.vehicle_id IS NULL)
    OR EXISTS (SELECT 1 FROM owner_vehicles GROUP BY vehicle_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Every vehicle must have exactly one owner before migration 020';
  END IF;
  IF EXISTS (SELECT 1 FROM officer_area_assignments oa LEFT JOIN area_manager_assignments ma ON ma.manager_id=oa.manager_id WHERE ma.id IS NULL) THEN
    RAISE EXCEPTION 'Every officer assignment must resolve to an area before migration 020';
  END IF;
  IF EXISTS (SELECT 1 FROM challans WHERE area_id IS NULL) THEN
    RAISE EXCEPTION 'Every challan must have an area before migration 020';
  END IF;
END $$;

INSERT INTO
  retired_operational_records (source_table, legacy_id, record)
SELECT
  'owner_vehicles',
  vehicle_id,
  to_jsonb(link)
FROM
  owner_vehicles link
ON CONFLICT DO NOTHING;

ALTER TABLE vehicles
ADD COLUMN owner_id UUID REFERENCES users (id);

UPDATE vehicles v
SET
  owner_id = ov.owner_id
FROM
  owner_vehicles ov
WHERE
  ov.vehicle_id = v.id;

ALTER TABLE vehicles
ALTER COLUMN owner_id
SET NOT NULL;

CREATE INDEX vehicles_owner_idx ON vehicles (owner_id);

DROP TABLE owner_vehicles;

CREATE TABLE challan_jurisdictions (
  challan_id UUID PRIMARY KEY REFERENCES challans (id) ON DELETE CASCADE,
  area_id UUID NOT NULL REFERENCES areas (id)
);

INSERT INTO
  challan_jurisdictions (challan_id, area_id)
SELECT
  id,
  area_id
FROM
  challans;

CREATE INDEX challan_jurisdictions_area_idx ON challan_jurisdictions (area_id);

ALTER TABLE challans
DROP COLUMN area_id;

CREATE VIEW challan_records AS
SELECT
  c.*,
  jurisdiction.area_id
FROM
  challans c
  JOIN challan_jurisdictions jurisdiction ON jurisdiction.challan_id = c.id;

ALTER TABLE officer_area_assignments
ADD COLUMN area_id UUID REFERENCES areas (id);

UPDATE officer_area_assignments oa
SET
  area_id = ma.area_id
FROM
  area_manager_assignments ma
WHERE
  ma.manager_id = oa.manager_id;

ALTER TABLE officer_area_assignments
ALTER COLUMN area_id
SET NOT NULL;

ALTER TABLE officer_area_assignments
DROP COLUMN manager_id;

DROP INDEX IF EXISTS officer_assignment_manager_idx;

CREATE INDEX officer_assignment_area_idx ON officer_area_assignments (area_id, active_from DESC);

CREATE VIEW officer_assignments_with_manager AS
SELECT
  assignment.*,
  manager_assignment.manager_id
FROM
  officer_area_assignments assignment
  LEFT JOIN area_manager_assignments manager_assignment ON manager_assignment.area_id = assignment.area_id;

INSERT INTO
  retired_operational_records (source_table, legacy_id, record)
SELECT
  'payment_events',
  id,
  to_jsonb(event)
FROM
  payment_events event
ON CONFLICT DO NOTHING;

INSERT INTO
  retired_operational_records (source_table, legacy_id, record)
SELECT
  'payments',
  id,
  to_jsonb(payment)
FROM
  payments payment
ON CONFLICT DO NOTHING;

INSERT INTO
  retired_operational_records (source_table, legacy_id, record)
SELECT
  'notification_deliveries',
  id,
  to_jsonb(delivery)
FROM
  notification_deliveries delivery
ON CONFLICT DO NOTHING;

DROP TABLE payment_events;

DELETE FROM payments
WHERE
  id NOT IN (
    SELECT DISTINCT
      ON (challan_id) id
    FROM
      payments
    WHERE
      status = 'successful'
    ORDER BY
      challan_id,
      updated_at DESC,
      id DESC
  );

UPDATE payments
SET
  created_at = updated_at;

ALTER TABLE payments
DROP COLUMN provider_reference;

ALTER TABLE payments
DROP COLUMN status;

CREATE UNIQUE INDEX payments_one_per_challan_idx ON payments (challan_id);

UPDATE challans
SET
  payment_status = 'unpaid'
WHERE
  payment_status NOT IN ('paid', 'unpaid');

DROP TABLE notification_deliveries;

COMMIT;
