-- 0003_audit_roles (T007): append-only service_audit (FR-003, D12) and the privileges of the
-- runtime role (TM-10, TM-24). The roles app_migrator and app_runtime must exist before this
-- migration runs: created by tests/integration/global-setup.ts (tests), docker/initdb (local)
-- and by the project owner in real environments (migrations/README.md).

CREATE TABLE service_audit (
  id bigint NOT NULL GENERATED ALWAYS AS IDENTITY,
  -- No foreign key: entries outlive the service (FR-003 (2)).
  service_id uuid NOT NULL,
  service_name varchar(100) NOT NULL,
  action text NOT NULL,
  changes jsonb NOT NULL,
  -- No foreign key to F2 users either: entries outlive the account.
  actor_user_id uuid NOT NULL,
  actor_name varchar(100) NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_audit_pkey PRIMARY KEY (id),
  CONSTRAINT service_audit_action_check
    CHECK (action IN ('create', 'update', 'deactivate', 'reactivate', 'delete'))
);

-- The log is read per service, newest first.
CREATE INDEX service_audit_service_id_idx ON service_audit (service_id, id);

-- FR-003 (4): entries are append-only for app_runtime and application code. app_runtime has no
-- UPDATE, DELETE or TRUNCATE privilege, and these triggers reject every ordinary UPDATE, DELETE
-- or TRUNCATE whatever the role, raised with the stable name service_audit_append_only. The
-- table owner (app_migrator) or a superuser can still disable or drop the triggers: that is a
-- DDL change, made in a migration, never by the application.
CREATE FUNCTION service_audit_block_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'service_audit is append-only (% is not allowed)', TG_OP
    USING CONSTRAINT = 'service_audit_append_only', TABLE = 'service_audit';
END;
$$;

CREATE TRIGGER service_audit_append_only
  BEFORE UPDATE OR DELETE ON service_audit
  FOR EACH ROW EXECUTE FUNCTION service_audit_block_change();

CREATE TRIGGER service_audit_no_truncate
  BEFORE TRUNCATE ON service_audit
  FOR EACH STATEMENT EXECUTE FUNCTION service_audit_block_change();

-- TM-24: app_runtime gets DML on the catalog tables only, insert/read on the log, no DDL
-- (it owns nothing and has no CREATE on the schema or the database).
GRANT SELECT, INSERT, UPDATE, DELETE ON
  location, service, barber, barber_service,
  opening_hours, shift_template, shift_exception, location_closure, barber_time_off
  TO app_runtime;
GRANT SELECT, INSERT ON service_audit TO app_runtime;
