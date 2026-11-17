-- Enforce the appeal policy: an owner may submit only one appeal per challan.
-- This also prevents concurrent requests from creating a new appeal after a rejection.
CREATE UNIQUE INDEX IF NOT EXISTS appeal_single_per_challan_idx
  ON appeals(challan_id);
