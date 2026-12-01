-- Account availability is determined by valid credentials and role/area scope.
-- Historical user rows remain for foreign keys and audit records.
ALTER TABLE users
DROP COLUMN IF EXISTS is_active;
