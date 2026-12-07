-- Allow PostgreSQL FK ON DELETE SET NULL to clear audit_logs.admin_id when a STAFF admin
-- is permanently removed, while keeping every audit log row and field strictly append-only.
CREATE OR REPLACE FUNCTION prevent_audit_logs_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.admin_id IS NULL
     AND OLD.admin_id IS NOT NULL
     AND NEW.id = OLD.id
     AND NEW.action = OLD.action
     AND NEW.entity = OLD.entity
     AND NEW.entity_id = OLD.entity_id
     AND NEW.before IS NOT DISTINCT FROM OLD.before
     AND NEW.after IS NOT DISTINCT FROM OLD.after
     AND NEW.created_at = OLD.created_at
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only; UPDATE and DELETE operations are prohibited';
END;
$$ LANGUAGE plpgsql;
