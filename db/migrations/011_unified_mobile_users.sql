-- Run in a transaction after migration 010. Existing staff receive non-routable
-- development numbers 0000000001 onward; replace them before real SMS delivery.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM owners WHERE user_id IS NULL) THEN
    RAISE EXCEPTION 'Every owner must be linked to a user before migration';
  END IF;
  IF EXISTS (
    SELECT u.id FROM users u
    LEFT JOIN user_roles ur ON ur.user_id = u.id
    GROUP BY u.id HAVING count(ur.role_id) <> 1
  ) THEN
    RAISE EXCEPTION 'Every user must have exactly one role before migration';
  END IF;
END $$;

ALTER TABLE users
ADD COLUMN mobile TEXT;

ALTER TABLE users
ADD COLUMN role TEXT;

UPDATE users u
SET
  mobile = o.mobile
FROM
  owners o
WHERE
  o.user_id = u.id;

UPDATE users u
SET role = r.code
FROM
  user_roles ur
  JOIN roles r ON r.id = ur.role_id
WHERE
  ur.user_id = u.id;

-- Reserve the initial administrator identity before numbering other staff.
UPDATE users
SET
  mobile = '0000000000'
WHERE
  role = 'system_admin'
  AND mobile IS NULL;

WITH
  numbered AS (
    SELECT
      id,
      row_number() OVER (
        ORDER BY
          role,
          display_name,
          id
      ) AS position
    FROM
      users
    WHERE
      mobile IS NULL
  )
UPDATE users u
SET
  mobile = '000000' || lpad(numbered.position::text, 4, '0')
FROM
  numbered
WHERE
  u.id = numbered.id;

ALTER TABLE users
ALTER COLUMN mobile
SET NOT NULL;

ALTER TABLE users
ALTER COLUMN role
SET NOT NULL;

ALTER TABLE users
ADD CONSTRAINT users_mobile_format_check CHECK (mobile ~ '^[0-9]{10}$');

ALTER TABLE users
ADD CONSTRAINT users_role_check CHECK (
  role IN (
    'system_admin',
    'area_manager',
    'police_officer',
    'vehicle_owner'
  )
);

ALTER TABLE users
ADD CONSTRAINT users_mobile_key UNIQUE (mobile);

ALTER TABLE owner_vehicles
DROP CONSTRAINT owner_vehicles_owner_id_fkey;

UPDATE owner_vehicles item
SET
  owner_id = o.user_id
FROM
  owners o
WHERE
  item.owner_id = o.id;

ALTER TABLE owner_vehicles
ADD CONSTRAINT owner_vehicles_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users (id);

ALTER TABLE driver_licences
DROP CONSTRAINT driver_licences_owner_id_fkey;

UPDATE driver_licences item
SET
  owner_id = o.user_id
FROM
  owners o
WHERE
  item.owner_id = o.id;

ALTER TABLE driver_licences
ADD CONSTRAINT driver_licences_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users (id);

ALTER TABLE appeals
DROP CONSTRAINT appeals_owner_id_fkey;

UPDATE appeals item
SET
  owner_id = o.user_id
FROM
  owners o
WHERE
  item.owner_id = o.id;

ALTER TABLE appeals
ADD CONSTRAINT appeals_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users (id);

ALTER TABLE notifications
DROP CONSTRAINT notifications_owner_id_fkey;

UPDATE notifications item
SET
  owner_id = o.user_id
FROM
  owners o
WHERE
  item.owner_id = o.id;

ALTER TABLE notifications
ADD CONSTRAINT notifications_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users (id);

ALTER TABLE otp_challenges
DROP CONSTRAINT otp_challenges_owner_fk;

DELETE FROM otp_challenges
WHERE
  owner_id IS NULL;

UPDATE otp_challenges item
SET
  owner_id = o.user_id
FROM
  owners o
WHERE
  item.owner_id = o.id;

ALTER TABLE otp_challenges
RENAME COLUMN owner_id TO user_id;

ALTER TABLE otp_challenges
ADD CONSTRAINT otp_challenges_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE otp_challenges
ALTER COLUMN user_id
SET NOT NULL;

-- Retain audit events after an actor is deleted, as required for auditability.
ALTER TABLE audit_logs
DROP CONSTRAINT audit_logs_actor_id_fkey;

ALTER TABLE audit_logs
ADD CONSTRAINT audit_logs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES users (id) ON DELETE SET NULL;

-- Assignment tables contain current assignments only.
DELETE FROM area_manager_assignments
WHERE
  active_to IS NOT NULL;

DELETE FROM officer_area_assignments
WHERE
  active_to IS NOT NULL;

ALTER TABLE area_manager_assignments
ADD CONSTRAINT area_manager_assignment_current_check CHECK (active_to IS NULL);

ALTER TABLE officer_area_assignments
ADD CONSTRAINT officer_assignment_current_check CHECK (active_to IS NULL);

DROP TABLE owners;

DROP TABLE user_roles;

DROP TABLE roles;

ALTER TABLE users
DROP COLUMN email;

ALTER TABLE users
DROP COLUMN password_hash;
