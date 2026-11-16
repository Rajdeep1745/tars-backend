-- Run this file in pgAdmin Query Tool after creating and connecting to a database named tars.
-- In pgAdmin: Databases > Create > Database > Name: tars, then open Query Tool for tars.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE,
  password_hash TEXT,
  display_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS user_roles (
  user_id UUID NOT NULL REFERENCES users(id),
  role_id UUID NOT NULL REFERENCES roles(id),
  PRIMARY KEY (user_id, role_id)
);
CREATE TABLE IF NOT EXISTS areas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT UNIQUE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS login_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier_hash TEXT NOT NULL,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  succeeded BOOLEAN NOT NULL,
  ip_address INET
);
CREATE TABLE IF NOT EXISTS otp_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  attempts_remaining SMALLINT NOT NULL DEFAULT 5,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS violation_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fine_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  violation_type_id UUID NOT NULL REFERENCES violation_types(id),
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  effective_from DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (violation_type_id, effective_from)
);
CREATE TABLE IF NOT EXISTS area_manager_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manager_id UUID NOT NULL REFERENCES users(id),
  area_id UUID NOT NULL REFERENCES areas(id),
  active_from DATE NOT NULL,
  active_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users(id),
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id UUID,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_attempts_identifier_idx ON login_attempts(identifier_hash, attempted_at DESC);
CREATE INDEX IF NOT EXISTS fine_rules_lookup_idx ON fine_rules(violation_type_id, effective_from DESC) WHERE is_active;
CREATE INDEX IF NOT EXISTS area_manager_assignment_active_idx ON area_manager_assignments(manager_id, active_from DESC);
CREATE INDEX IF NOT EXISTS audit_logs_actor_created_idx ON audit_logs(actor_id, created_at DESC);

INSERT INTO roles (code, name) VALUES
  ('system_admin', 'System Administrator'),
  ('area_manager', 'Area Manager'),
  ('police_officer', 'Police Officer'),
  ('vehicle_owner', 'Vehicle Owner')
ON CONFLICT (code) DO NOTHING;
INSERT INTO areas (name) VALUES ('Bengaluru Central') ON CONFLICT (name) DO NOTHING;
INSERT INTO users (email, password_hash, display_name) VALUES
  ('admin@tars.local', crypt('Tars@2026', gen_salt('bf')), 'Ananya Rao'),
  ('manager@tars.local', crypt('Tars@2026', gen_salt('bf')), 'Vikram Menon'),
  ('officer@tars.local', crypt('Tars@2026', gen_salt('bf')), 'Inspector Arjun Shah')
ON CONFLICT (email) DO NOTHING;
INSERT INTO user_roles (user_id, role_id)
SELECT users.id, roles.id FROM users JOIN roles ON
  (users.email = 'admin@tars.local' AND roles.code = 'system_admin') OR
  (users.email = 'manager@tars.local' AND roles.code = 'area_manager') OR
  (users.email = 'officer@tars.local' AND roles.code = 'police_officer')
ON CONFLICT DO NOTHING;

INSERT INTO area_manager_assignments (manager_id, area_id, active_from)
SELECT users.id, areas.id, CURRENT_DATE
FROM users CROSS JOIN areas
WHERE users.email = 'manager@tars.local' AND areas.name = 'Bengaluru Central'
  AND NOT EXISTS (
    SELECT 1 FROM area_manager_assignments existing
    WHERE existing.manager_id = users.id AND existing.area_id = areas.id AND existing.active_to IS NULL
  );
