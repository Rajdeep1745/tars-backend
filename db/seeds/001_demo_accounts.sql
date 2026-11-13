-- Run after db/migrations/001_foundation.sql while connected to the tars database.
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
