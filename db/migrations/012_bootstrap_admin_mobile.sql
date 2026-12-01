-- Existing development databases upgraded before the initial admin number was reserved.
-- Never replace a separately configured administrator mobile number.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE mobile = '0000000000' AND role <> 'system_admin') THEN
    RAISE EXCEPTION 'Bootstrap mobile 0000000000 belongs to another user';
  END IF;

  UPDATE users
  SET mobile = '0000000000', updated_at = NOW()
  WHERE role = 'system_admin' AND mobile = '0000000009';
END $$;
