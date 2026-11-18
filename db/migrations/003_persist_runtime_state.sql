-- Persist operational state that was previously held by Node.js services.
-- Apply after 002_owner_self_service.sql.
CREATE TABLE
  officer_area_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid (),
    officer_id UUID NOT NULL REFERENCES users (id),
    area_id UUID NOT NULL REFERENCES areas (id),
    manager_id UUID NOT NULL REFERENCES users (id),
    active_from DATE NOT NULL,
    active_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

ALTER TABLE otp_challenges
ADD CONSTRAINT otp_challenges_owner_fk FOREIGN KEY (owner_id) REFERENCES owners (id);

ALTER TABLE challans
ADD COLUMN officer_id UUID REFERENCES users (id),
ADD COLUMN LOCATION TEXT;

CREATE UNIQUE INDEX officer_assignment_active_idx ON officer_area_assignments (officer_id)
WHERE
  active_to IS NULL;

CREATE INDEX officer_assignment_area_idx ON officer_area_assignments (area_id, active_from DESC)
WHERE
  active_to IS NULL;

CREATE INDEX otp_challenges_active_idx ON otp_challenges (id, expires_at)
WHERE
  consumed_at IS NULL;

CREATE UNIQUE INDEX area_manager_single_active_idx ON area_manager_assignments (manager_id)
WHERE
  active_to IS NULL;

CREATE UNIQUE INDEX appeal_single_active_idx ON appeals (challan_id)
WHERE
  status NOT IN ('withdrawn', 'resolved', 'approved', 'rejected');