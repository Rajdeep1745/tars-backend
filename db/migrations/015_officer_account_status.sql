-- Officer account access can be suspended without changing other user roles.
ALTER TABLE users
ADD COLUMN IF NOT EXISTS officer_enabled BOOLEAN NOT NULL DEFAULT TRUE;
