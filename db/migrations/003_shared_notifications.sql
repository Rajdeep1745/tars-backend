-- Additive upgrade: owner_id remains the recipient column for compatibility.
BEGIN;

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
