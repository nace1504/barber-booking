-- 0001_catalog (T005): location, service, barber, barber_service.
-- Data model: docs/features/6-catalog/plan.md ("Thay đổi dữ liệu: mô hình dữ liệu").
-- Every constraint has an explicit, stable name: src/server/db/errors.ts (T009) maps database
-- errors by SQLSTATE + constraint name, so renaming a constraint is a breaking change.

-- Needed by the EXCLUDE constraints of 0002_schedule (uuid = in a gist index). Trusted extension:
-- the database owner (app_migrator) may create it.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Keeps updated_at current on every catalog table.
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TABLE location (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name varchar(100) NOT NULL,
  -- G-5: names are compared case-insensitively (lower() folds Vietnamese on a UTF-8 database).
  name_key text NOT NULL GENERATED ALWAYS AS (lower(name)) STORED,
  address varchar(200) NOT NULL,
  phone varchar(11) NOT NULL,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  schedule_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT location_pkey PRIMARY KEY (id),
  -- Not empty, no whitespace of any kind (space, tab, newline, ...) at either end.
  CONSTRAINT location_name_check CHECK (name ~ '^\S(.*\S)?$'),
  CONSTRAINT location_name_key_unique UNIQUE (name_key),
  CONSTRAINT location_phone_check CHECK (phone ~ '^0[0-9]{9,10}$'),
  CONSTRAINT location_version_check CHECK (version > 0),
  CONSTRAINT location_schedule_version_check CHECK (schedule_version > 0)
);

CREATE TABLE service (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name varchar(100) NOT NULL,
  name_key text NOT NULL GENERATED ALWAYS AS (lower(name)) STORED,
  description varchar(500),
  duration_min smallint NOT NULL,
  price_vnd integer NOT NULL,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_pkey PRIMARY KEY (id),
  CONSTRAINT service_name_check CHECK (name ~ '^\S(.*\S)?$'),
  CONSTRAINT service_name_key_unique UNIQUE (name_key),
  CONSTRAINT service_duration_min_check
    CHECK (duration_min BETWEEN 30 AND 240 AND duration_min % 30 = 0),
  CONSTRAINT service_price_vnd_check CHECK (price_vnd > 0),
  CONSTRAINT service_version_check CHECK (version > 0)
);

-- NFR-006 / D11: a barber has a display name only, no personal data.
CREATE TABLE barber (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL,
  display_name varchar(50) NOT NULL,
  name_key text NOT NULL GENERATED ALWAYS AS (lower(display_name)) STORED,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  services_version integer NOT NULL DEFAULT 1,
  schedule_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT barber_pkey PRIMARY KEY (id),
  -- D20 / FR-007 (2): a location with barbers (active or not) cannot be deleted.
  CONSTRAINT barber_location_id_fkey FOREIGN KEY (location_id)
    REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT barber_display_name_check CHECK (display_name ~ '^\S(.*\S)?$'),
  -- FR-004 (4)(5): unique per location, the same name is allowed at another location.
  CONSTRAINT barber_location_name_key_unique UNIQUE (location_id, name_key),
  -- Reserved for F3 (FR-013): appointment(barber_id, location_id) references this pair.
  CONSTRAINT barber_id_location_id_unique UNIQUE (id, location_id),
  CONSTRAINT barber_version_check CHECK (version > 0),
  CONSTRAINT barber_services_version_check CHECK (services_version > 0),
  CONSTRAINT barber_schedule_version_check CHECK (schedule_version > 0)
);

-- A5 / FR-004 (3): a barber never moves to another location. Reported as a check violation
-- (23514) named barber_location_id_immutable so that it maps like the other constraints.
CREATE FUNCTION barber_block_location_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'barber.location_id cannot be changed'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'barber_location_id_immutable',
          TABLE = 'barber', COLUMN = 'location_id';
END;
$$;

CREATE TRIGGER barber_location_id_immutable
  BEFORE UPDATE OF location_id ON barber
  FOR EACH ROW WHEN (OLD.location_id IS DISTINCT FROM NEW.location_id)
  EXECUTE FUNCTION barber_block_location_change();

CREATE TABLE barber_service (
  barber_id uuid NOT NULL,
  service_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT barber_service_pkey PRIMARY KEY (barber_id, service_id),
  -- FR-007 (3)(4): deleting a service or a barber removes its assignments.
  CONSTRAINT barber_service_barber_id_fkey FOREIGN KEY (barber_id)
    REFERENCES barber (id) ON DELETE CASCADE,
  CONSTRAINT barber_service_service_id_fkey FOREIGN KEY (service_id)
    REFERENCES service (id) ON DELETE CASCADE
);

-- The primary key leads with barber_id; this index serves the service side of the cascade.
CREATE INDEX barber_service_service_id_idx ON barber_service (service_id);

CREATE TRIGGER location_set_updated_at BEFORE UPDATE ON location
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER service_set_updated_at BEFORE UPDATE ON service
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER barber_set_updated_at BEFORE UPDATE ON barber
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER barber_service_set_updated_at BEFORE UPDATE ON barber_service
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
