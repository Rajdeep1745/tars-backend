-- Run this file in pgAdmin Query Tool after creating and connecting to a database named tars.
-- In pgAdmin: Databases > Create > Database > Name: tars, then open Query Tool for tars.
-- Fresh local development setup: current schema and administrator only.
-- Run only on a new database; this file does not apply upgrades to existing databases.
BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile TEXT UNIQUE NOT NULL CHECK (mobile ~ '^[0-9]{10}$'),
  role TEXT NOT NULL CHECK (
    role IN (
      'system_admin',
      'area_manager',
      'police_officer',
      'vehicle_owner'
    )
  ),
  display_name TEXT NOT NULL,
  officer_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS areas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  NAME TEXT UNIQUE NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS violation_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  NAME TEXT NOT NULL,
  description TEXT NOT NULL,
  fine_amount NUMERIC(12, 2) NOT NULL CHECK (fine_amount > 0),
  fine_effective_from DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS area_manager_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manager_id UUID NOT NULL REFERENCES users (id),
  area_id UUID NOT NULL REFERENCES areas (id),
  active_from DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users (id) ON DELETE SET NULL,
  ACTION TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id UUID,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS area_manager_assignment_active_idx ON area_manager_assignments (manager_id, active_from DESC);

CREATE INDEX IF NOT EXISTS audit_logs_actor_created_idx ON audit_logs (actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users (id),
  registration_number TEXT UNIQUE NOT NULL,
  make TEXT NOT NULL,
  model TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS driver_licences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users (id),
  licence_number TEXT UNIQUE NOT NULL,
  expires_at DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS challans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challan_number TEXT UNIQUE NOT NULL,
  vehicle_id UUID NOT NULL REFERENCES vehicles (id),
  officer_id UUID REFERENCES users (id),
  area_id UUID NOT NULL REFERENCES areas (id),
  LOCATION TEXT,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS challans_area_idx ON challans (area_id);

CREATE TABLE IF NOT EXISTS challan_violations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challan_id UUID NOT NULL REFERENCES challans (id),
  violation_type_id UUID REFERENCES violation_types (id),
  fine_snapshot NUMERIC(12, 2) NOT NULL CHECK (fine_snapshot >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scheduled_fine_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  violation_type_id UUID NOT NULL REFERENCES violation_types (id),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  effective_from DATE NOT NULL,
  created_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (violation_type_id, effective_from)
);

CREATE INDEX IF NOT EXISTS scheduled_fine_changes_due_idx ON scheduled_fine_changes (effective_from);

CREATE OR REPLACE FUNCTION apply_due_fine_changes (
  as_of DATE DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE change RECORD; previous RECORD;
BEGIN
  -- All pricing writes use this transaction lock, including concurrent API instances.
  PERFORM pg_advisory_xact_lock(847291, 1);
  FOR change IN SELECT * FROM scheduled_fine_changes WHERE effective_from <= as_of
    ORDER BY effective_from,violation_type_id FOR UPDATE
  LOOP
    SELECT fine_amount,fine_effective_from INTO previous FROM violation_types
      WHERE id=change.violation_type_id FOR UPDATE;
    UPDATE violation_types SET fine_amount=change.amount,
      fine_effective_from=change.effective_from,updated_at=NOW()
      WHERE id=change.violation_type_id;
    INSERT INTO audit_logs(actor_id,action,resource_type,resource_id,context)
      VALUES(change.created_by,'SCHEDULED_FINE_APPLIED','violation_type',change.violation_type_id,
        jsonb_build_object('previousAmount',previous.fine_amount,'previousEffectiveFrom',previous.fine_effective_from,
        'amount',change.amount,'effectiveFrom',change.effective_from,'scheduledChangeId',change.id));
    DELETE FROM scheduled_fine_changes WHERE id=change.id;
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS evidence_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challan_id UUID REFERENCES challans (id),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challan_id UUID NOT NULL UNIQUE REFERENCES challans (id),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appeal_reference TEXT UNIQUE NOT NULL,
  owner_id UUID NOT NULL REFERENCES users (id),
  challan_id UUID NOT NULL REFERENCES challans (id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted',
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS appeal_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appeal_id UUID NOT NULL REFERENCES appeals (id),
  status TEXT NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS appeal_evidence (
  appeal_id UUID NOT NULL REFERENCES appeals (id),
  evidence_file_id UUID NOT NULL REFERENCES evidence_files (id),
  PRIMARY KEY (appeal_id, evidence_file_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users (id),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  TYPE TEXT NOT NULL,
  reference TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS officer_area_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  officer_id UUID NOT NULL REFERENCES users (id),
  area_id UUID NOT NULL REFERENCES areas (id),
  active_from DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS officer_assignment_unique_officer_idx ON officer_area_assignments (officer_id);

CREATE INDEX IF NOT EXISTS officer_assignment_area_idx ON officer_area_assignments (area_id, active_from DESC);

CREATE OR REPLACE VIEW officer_assignments_with_manager AS
SELECT
  assignment.*,
  manager_assignment.manager_id
FROM
  officer_area_assignments assignment
  LEFT JOIN area_manager_assignments manager_assignment ON manager_assignment.area_id = assignment.area_id;

CREATE INDEX IF NOT EXISTS challans_vehicle_issued_idx ON challans (vehicle_id, issued_at DESC);

CREATE INDEX IF NOT EXISTS vehicles_owner_idx ON vehicles (owner_id);

CREATE INDEX IF NOT EXISTS appeals_owner_submitted_idx ON appeals (owner_id, submitted_at DESC);

CREATE INDEX IF NOT EXISTS notifications_owner_created_idx ON notifications (owner_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS area_manager_single_active_idx ON area_manager_assignments (manager_id);

CREATE UNIQUE INDEX IF NOT EXISTS area_manager_area_single_active_idx ON area_manager_assignments (area_id);

CREATE UNIQUE INDEX IF NOT EXISTS appeal_single_active_idx ON appeals (challan_id)
WHERE
  status NOT IN ('withdrawn', 'resolved', 'approved', 'rejected');

-- Persisted evidence is used by owner appeals and police-officer challan issuance.
ALTER TABLE evidence_files
ADD COLUMN IF NOT EXISTS CONTENT BYTEA;

ALTER TABLE evidence_files
ADD COLUMN IF NOT EXISTS byte_size INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'evidence_files_byte_size_check'
  ) THEN
    ALTER TABLE evidence_files
      ADD CONSTRAINT evidence_files_byte_size_check
      CHECK (byte_size IS NULL OR byte_size > 0);
  END IF;
END $$;

-- An owner can submit only one appeal for a challan, including after rejection.
-- Resolve historical duplicate appeals before adding this index to an existing database.
CREATE UNIQUE INDEX IF NOT EXISTS appeal_single_per_challan_idx ON appeals (challan_id);

CREATE TABLE IF NOT EXISTS owner_document_uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users (id),
  vehicle_id UUID REFERENCES vehicles (id),
  document_type TEXT NOT NULL CHECK (
    document_type IN (
      'driving_licence',
      'pollution_certificate',
      'registration_certificate',
      'insurance',
      'other'
    )
  ),
  custom_name TEXT,
  document_number TEXT NOT NULL,
  valid_until DATE NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (
    mime_type IN ('application/pdf', 'image/png', 'image/jpeg')
  ),
  content BYTEA NOT NULL,
  byte_size INTEGER NOT NULL CHECK (
    byte_size > 0
    AND byte_size <= 5242880
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (
      document_type = 'driving_licence'
      AND vehicle_id IS NULL
      AND custom_name IS NULL
    )
    OR (
      document_type = 'other'
      AND vehicle_id IS NOT NULL
      AND NULLIF(trim(custom_name), '') IS NOT NULL
    )
    OR (
      document_type NOT IN ('driving_licence', 'other')
      AND vehicle_id IS NOT NULL
      AND custom_name IS NULL
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS owner_document_one_licence ON owner_document_uploads (owner_id)
WHERE
  document_type = 'driving_licence';

CREATE UNIQUE INDEX IF NOT EXISTS owner_document_one_vehicle_type ON owner_document_uploads (vehicle_id, document_type)
WHERE
  document_type <> 'other';

CREATE UNIQUE INDEX IF NOT EXISTS owner_document_other_name ON owner_document_uploads (vehicle_id, lower(custom_name))
WHERE
  document_type = 'other';

CREATE INDEX IF NOT EXISTS owner_document_vehicle_idx ON owner_document_uploads (vehicle_id);

-- One current officer review per uploaded document. Audit logs retain later changes.
CREATE TABLE IF NOT EXISTS document_verifications (
  document_id UUID PRIMARY KEY REFERENCES owner_document_uploads (id) ON DELETE CASCADE,
  officer_id UUID NOT NULL REFERENCES users (id),
  outcome TEXT NOT NULL CHECK (
    outcome IN ('verified', 'issue_found', 'not_available')
  ),
  note TEXT,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS challans_officer_issued_idx ON challans (officer_id, issued_at DESC);

INSERT INTO
  users (mobile, role, display_name)
VALUES
  ('0000000000', 'system_admin', 'Jinea Saha')
ON CONFLICT (mobile) DO NOTHING;

ALTER TABLE notifications
ADD COLUMN IF NOT EXISTS target TEXT;

ALTER TABLE notifications
ADD COLUMN IF NOT EXISTS event_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS notifications_recipient_event_idx ON notifications (owner_id, event_key);

-- Account deletion already removes assignments; recipient notifications follow the account.
ALTER TABLE notifications
DROP CONSTRAINT IF EXISTS notifications_owner_id_fkey;

ALTER TABLE notifications
ADD CONSTRAINT notifications_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS notifications_unread_idx ON notifications (owner_id)
WHERE
  read_at IS NULL;

CREATE TABLE IF NOT EXISTS notification_jobs (
  kind TEXT NOT NULL,
  source_id UUID NOT NULL,
  due_date DATE NOT NULL,
  scheduled BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (kind, source_id)
);

CREATE INDEX IF NOT EXISTS notification_jobs_due_idx ON notification_jobs (due_date);

CREATE OR REPLACE FUNCTION emit_notification (
  recipient UUID,
  heading TEXT,
  body TEXT,
  notification_type TEXT,
  ref TEXT,
  destination TEXT,
  event TEXT
) RETURNS void LANGUAGE sql AS $$
  INSERT INTO notifications(owner_id,title,message,type,reference,target,event_key)
  SELECT recipient,heading,body,notification_type,ref,destination,event
  WHERE recipient IS NOT NULL
  ON CONFLICT(owner_id,event_key) DO NOTHING;
$$;

CREATE OR REPLACE FUNCTION notify_role (
  recipient_role TEXT,
  heading TEXT,
  body TEXT,
  notification_type TEXT,
  ref TEXT,
  destination TEXT,
  event TEXT
) RETURNS void LANGUAGE sql AS $$
  INSERT INTO notifications(owner_id,title,message,type,reference,target,event_key)
  SELECT id,heading,body,notification_type,ref,destination,event FROM users WHERE role=recipient_role
  ON CONFLICT(owner_id,event_key) DO NOTHING;
$$;

CREATE OR REPLACE FUNCTION capture_notification_event () RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE today DATE := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date;
  area_name TEXT; person_name TEXT; manager RECORD; item RECORD; event TEXT;
BEGIN
  IF TG_TABLE_NAME='area_manager_assignments' THEN
    IF TG_OP='DELETE' THEN
      DELETE FROM notification_jobs WHERE kind='manager' AND source_id=OLD.id;
      RETURN OLD;
    END IF;
    IF TG_OP='UPDATE' THEN
      IF (NEW.manager_id,NEW.area_id,NEW.active_from) IS NOT DISTINCT FROM (OLD.manager_id,OLD.area_id,OLD.active_from)
        THEN RETURN NEW; END IF;
    END IF;
    SELECT name INTO area_name FROM areas WHERE id=NEW.area_id;
    SELECT display_name INTO person_name FROM users WHERE id=NEW.manager_id;
    event := 'manager-assignment:'||NEW.id||':'||NEW.active_from;
    PERFORM emit_notification(NEW.manager_id,'Area assignment',format('You are assigned to %s from %s.',area_name,
      NEW.active_from),'assignment',area_name,'/manager/overview',event);
    INSERT INTO notification_jobs VALUES('manager',NEW.id,NEW.active_from,NEW.active_from>today) ON CONFLICT(kind,
      source_id) DO UPDATE SET due_date=EXCLUDED.due_date,scheduled=EXCLUDED.scheduled;
  ELSIF TG_TABLE_NAME='officer_area_assignments' THEN
    IF TG_OP='DELETE' THEN
      DELETE FROM notification_jobs WHERE kind='officer' AND source_id=OLD.id;
      RETURN OLD;
    END IF;
    IF TG_OP='UPDATE' THEN
      IF (NEW.officer_id,NEW.area_id,NEW.active_from) IS NOT DISTINCT FROM (OLD.officer_id,OLD.area_id,OLD.active_from)
        THEN RETURN NEW; END IF;
    END IF;
    SELECT name INTO area_name FROM areas WHERE id=NEW.area_id;
    SELECT u.display_name INTO person_name FROM area_manager_assignments ma JOIN users u ON u.id=ma.manager_id
      WHERE ma.area_id=NEW.area_id;
    PERFORM emit_notification(NEW.officer_id,'Officer assignment',format('You are assigned to %s under %s from %s.',
      area_name,COALESCE(person_name,'the area manager'),NEW.active_from),'assignment',area_name,'/officer/overview',
      'officer-assignment:'||NEW.id||':'||NEW.active_from);
    INSERT INTO notification_jobs VALUES('officer',NEW.id,NEW.active_from,NEW.active_from>today) ON CONFLICT(kind,
      source_id) DO UPDATE SET due_date=EXCLUDED.due_date,scheduled=EXCLUDED.scheduled;
  ELSIF TG_TABLE_NAME='violation_types' THEN
    IF TG_OP='DELETE' THEN
      DELETE FROM notification_jobs WHERE kind='violation' AND source_id=OLD.id;
      RETURN OLD;
    END IF;
    IF TG_OP='UPDATE' THEN
      IF (NEW.name,NEW.code,NEW.description,NEW.fine_amount,NEW.fine_effective_from,NEW.is_active) IS NOT
        DISTINCT FROM (OLD.name,OLD.code,OLD.description,OLD.fine_amount,OLD.fine_effective_from,OLD.is_active)
        THEN RETURN NEW; END IF;
    END IF;
    IF NEW.is_active AND NEW.fine_effective_from>today THEN
      PERFORM notify_role('area_manager','Violation type scheduled',format('%s will be active from %s with a fine of INR %s.',
        NEW.name,NEW.fine_effective_from,NEW.fine_amount),'violation',NEW.code,'/manager/notifications',
        'violation-scheduled:'||NEW.id||':'||NEW.updated_at);
      INSERT INTO notification_jobs VALUES('violation',NEW.id,NEW.fine_effective_from,true) ON CONFLICT(kind,
        source_id) DO UPDATE SET due_date=EXCLUDED.due_date,scheduled=EXCLUDED.scheduled;
    ELSE
      DELETE FROM notification_jobs WHERE kind='violation' AND source_id=NEW.id;
    END IF;
  ELSIF TG_TABLE_NAME='scheduled_fine_changes' THEN
    SELECT name,code INTO item FROM violation_types WHERE id=NEW.violation_type_id;
    PERFORM notify_role('area_manager','Fine change scheduled',format('The fine for %s changes to INR %s on %s.',
      item.name,NEW.amount,NEW.effective_from),'fine',item.code,'/manager/notifications','fine-scheduled:'||NEW.id);
  ELSIF TG_TABLE_NAME='audit_logs' THEN
    SELECT name,code INTO item FROM violation_types WHERE id=NEW.resource_id;
    event := 'fine-active:'||(NEW.context->>'scheduledChangeId');
    PERFORM notify_role('system_admin','Scheduled fine change is active',format('%s now has a fine of INR %s.',
      item.name,NEW.context->>'amount'),'fine',item.code,'/admin/violation-types',event);
    PERFORM notify_role('area_manager','Scheduled fine change is active',format('%s now has a fine of INR %s.',
      item.name,NEW.context->>'amount'),'fine',item.code,'/manager/notifications',event);
  ELSIF TG_TABLE_NAME='appeals' THEN
    FOR manager IN SELECT ma.manager_id FROM challans c JOIN area_manager_assignments ma ON ma.area_id=c.area_id
      AND ma.active_from<=today WHERE c.id=NEW.challan_id LOOP
      PERFORM emit_notification(manager.manager_id,'New owner appeal',format('Appeal %s has been submitted for review.',
        NEW.appeal_reference),'appeal',NEW.appeal_reference,'/manager/appeals','appeal-submitted:'||NEW.id);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION deliver_due_notifications (
  as_of DATE DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE job RECORD; item RECORD; recipient RECORD; event TEXT;
BEGIN
  -- Serialize delivery across API instances; inserts and job removal commit together.
  PERFORM pg_advisory_xact_lock(847291,2);
  FOR job IN SELECT * FROM notification_jobs WHERE due_date<=as_of ORDER BY due_date FOR UPDATE LOOP
    event := job.kind||'-active:'||job.source_id||':'||job.due_date;
    IF job.kind='manager' THEN
      SELECT ma.*,a.name AS area,u.display_name AS person INTO item
      FROM area_manager_assignments ma JOIN areas a ON a.id=ma.area_id AND a.is_active JOIN users u ON u.id=ma.manager_id
      WHERE ma.id=job.source_id AND ma.active_from=job.due_date;
      IF FOUND THEN
        -- Immediate assignments notify officers too; admins only need scheduled activations.
        IF job.scheduled THEN
          PERFORM notify_role('system_admin','Scheduled manager is active',format('%s is now the manager of %s.',
            item.person,item.area),'assignment',item.area,'/admin/area-managers',event);
        END IF;
        FOR recipient IN SELECT officer_id FROM officer_area_assignments WHERE area_id=item.area_id LOOP
          PERFORM emit_notification(recipient.officer_id,'New area manager',format('%s is now your manager in %s.',
            item.person,item.area),'assignment',item.area,'/officer/overview',event);
        END LOOP;
      END IF;
    ELSIF job.kind='officer' THEN
      SELECT oa.*,u.display_name AS person,ma.manager_id INTO item
      FROM officer_area_assignments oa JOIN users u ON u.id=oa.officer_id AND u.officer_enabled
      JOIN areas a ON a.id=oa.area_id AND a.is_active
      JOIN area_manager_assignments ma ON ma.area_id=oa.area_id AND ma.active_from<=as_of
      WHERE oa.id=job.source_id AND oa.active_from=job.due_date;
      IF FOUND AND job.scheduled THEN
        PERFORM emit_notification(item.manager_id,'Scheduled officer is active',format('%s is now active in your area.',
          item.person),'assignment',item.person,'/manager/officers',event);
      END IF;
    ELSIF job.kind='violation' THEN
      SELECT * INTO item FROM violation_types WHERE id=job.source_id AND is_active AND fine_effective_from=job.due_date;
      IF FOUND THEN
        PERFORM notify_role('system_admin','Scheduled violation type is active',format('%s is now active with a fine of INR %s.',
          item.name,item.fine_amount),'violation',item.code,'/admin/violation-types',event);
        PERFORM notify_role('area_manager','Scheduled violation type is active',format('%s is now active with a fine of INR %s.',
          item.name,item.fine_amount),'violation',item.code,'/manager/notifications',event);
      END IF;
    END IF;
    DELETE FROM notification_jobs WHERE kind=job.kind AND source_id=job.source_id;
  END LOOP;
  -- valid_until is inclusive: notify on the following day, once per expiry date.
  FOR item IN SELECT d.*,v.registration_number FROM owner_document_uploads d LEFT JOIN vehicles v ON v.id=d.vehicle_id
    WHERE d.valid_until<as_of AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.owner_id=d.owner_id AND
    n.event_key='document-expired:'||d.id||':'||d.valid_until) LOOP
    PERFORM emit_notification(item.owner_id,'Document expired',format('%s%s expired on %s.',COALESCE(item.custom_name,
      replace(item.document_type,'_',' ')),CASE WHEN item.registration_number IS NULL THEN '' ELSE ' for '||item.registration_number
      END,item.valid_until),'document',COALESCE(item.registration_number,'Driving licence'),CASE WHEN item.vehicle_id
      IS NULL THEN '/owner/vehicles' ELSE '/owner/vehicles/'||item.vehicle_id||'/documents' END,'document-expired:'||item.id||':'||item.valid_until);
  END LOOP;
  FOR item IN SELECT * FROM driver_licences dl WHERE expires_at<as_of AND NOT EXISTS(SELECT 1 FROM owner_document_uploads
    d WHERE d.owner_id=dl.owner_id AND d.document_type='driving_licence') AND NOT EXISTS (SELECT 1 FROM notifications
    n WHERE n.owner_id=dl.owner_id AND n.event_key='licence-expired:'||dl.id||':'||dl.expires_at) LOOP
    PERFORM emit_notification(item.owner_id,'Driving licence expired',format('Your driving licence expired on %s.',
      item.expires_at),'document','Driving licence','/owner/vehicles','licence-expired:'||item.id||':'||item.expires_at);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS notifications_manager_assignment ON area_manager_assignments;

CREATE TRIGGER notifications_manager_assignment
AFTER INSERT OR UPDATE OR DELETE ON area_manager_assignments FOR EACH ROW
EXECUTE FUNCTION capture_notification_event ();

DROP TRIGGER IF EXISTS notifications_officer_assignment ON officer_area_assignments;

CREATE TRIGGER notifications_officer_assignment
AFTER INSERT OR UPDATE OR DELETE ON officer_area_assignments FOR EACH ROW
EXECUTE FUNCTION capture_notification_event ();

DROP TRIGGER IF EXISTS notifications_violation ON violation_types;

CREATE TRIGGER notifications_violation
AFTER INSERT OR UPDATE OR DELETE ON violation_types FOR EACH ROW
EXECUTE FUNCTION capture_notification_event ();

DROP TRIGGER IF EXISTS notifications_fine_schedule ON scheduled_fine_changes;

CREATE TRIGGER notifications_fine_schedule
AFTER INSERT ON scheduled_fine_changes FOR EACH ROW
EXECUTE FUNCTION capture_notification_event ();

DROP TRIGGER IF EXISTS notifications_fine_activation ON audit_logs;

CREATE TRIGGER notifications_fine_activation
AFTER INSERT ON audit_logs FOR EACH ROW WHEN (NEW.action = 'SCHEDULED_FINE_APPLIED')
EXECUTE FUNCTION capture_notification_event ();

DROP TRIGGER IF EXISTS notifications_appeal ON appeals;

CREATE TRIGGER notifications_appeal
AFTER INSERT ON appeals FOR EACH ROW
EXECUTE FUNCTION capture_notification_event ();

-- Enrol pre-existing future schedules without replaying historical staff events.
INSERT INTO
  notification_jobs
SELECT
  'manager',
  id,
  active_from,
  true
FROM
  area_manager_assignments
WHERE
  active_from > (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
ON CONFLICT DO NOTHING;

INSERT INTO
  notification_jobs
SELECT
  'officer',
  id,
  active_from,
  true
FROM
  officer_area_assignments
WHERE
  active_from > (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
ON CONFLICT DO NOTHING;

INSERT INTO
  notification_jobs
SELECT
  'violation',
  id,
  fine_effective_from,
  true
FROM
  violation_types
WHERE
  is_active
  AND fine_effective_from > (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
ON CONFLICT DO NOTHING;

COMMIT;
