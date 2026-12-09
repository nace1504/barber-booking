-- 0002_schedule (T006): opening hours, weekly shift template, shift exceptions, closures and
-- barber time off. Data model: docs/features/6-catalog/plan.md. Times of day are minutes from
-- 00:00 on a 30-minute grid (D4); weekdays are ISO (1 = Monday ... 7 = Sunday).
-- Constraint names are stable (error mapping by name, T009). EXCLUDE needs btree_gist (0001).

-- No row for a weekday = the location is closed that day (FR-008 (5)); one range per day (D6).
CREATE TABLE opening_hours (
  location_id uuid NOT NULL,
  weekday smallint NOT NULL,
  open_min smallint NOT NULL,
  close_min smallint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT opening_hours_pkey PRIMARY KEY (location_id, weekday),
  CONSTRAINT opening_hours_location_id_fkey FOREIGN KEY (location_id)
    REFERENCES location (id) ON DELETE CASCADE,
  CONSTRAINT opening_hours_weekday_check CHECK (weekday BETWEEN 1 AND 7),
  CONSTRAINT opening_hours_time_check CHECK (
    open_min >= 0 AND close_min <= 1410 AND open_min < close_min
    AND open_min % 30 = 0 AND close_min % 30 = 0)
);

CREATE TABLE shift_template (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  barber_id uuid NOT NULL,
  weekday smallint NOT NULL,
  start_min smallint NOT NULL,
  end_min smallint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shift_template_pkey PRIMARY KEY (id),
  CONSTRAINT shift_template_barber_id_fkey FOREIGN KEY (barber_id)
    REFERENCES barber (id) ON DELETE CASCADE,
  CONSTRAINT shift_template_weekday_check CHECK (weekday BETWEEN 1 AND 7),
  CONSTRAINT shift_template_time_check CHECK (
    start_min >= 0 AND end_min <= 1410 AND start_min < end_min
    AND start_min % 30 = 0 AND end_min % 30 = 0),
  -- FR-010 (2)(3), NFR-007 (a): no overlapping shifts; adjacent ones ([) ranges) are allowed.
  CONSTRAINT shift_template_no_overlap EXCLUDE USING gist (
    barber_id WITH =, weekday WITH =, int4range(start_min, end_min) WITH &&)
);

-- At least one row for (barber, date) = that date has an exception (D21).
CREATE TABLE shift_exception (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  barber_id uuid NOT NULL,
  work_date date NOT NULL,
  start_min smallint NOT NULL,
  end_min smallint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shift_exception_pkey PRIMARY KEY (id),
  CONSTRAINT shift_exception_barber_id_fkey FOREIGN KEY (barber_id)
    REFERENCES barber (id) ON DELETE CASCADE,
  CONSTRAINT shift_exception_time_check CHECK (
    start_min >= 0 AND end_min <= 1410 AND start_min < end_min
    AND start_min % 30 = 0 AND end_min % 30 = 0),
  CONSTRAINT shift_exception_no_overlap EXCLUDE USING gist (
    barber_id WITH =, work_date WITH =, int4range(start_min, end_min) WITH &&)
);

CREATE INDEX shift_exception_barber_id_work_date_idx ON shift_exception (barber_id, work_date);

-- Whole-day closures, one or more consecutive days (D7, FR-011). The reason is internal (G-9).
CREATE TABLE location_closure (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL,
  days daterange NOT NULL,
  reason varchar(200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT location_closure_pkey PRIMARY KEY (id),
  CONSTRAINT location_closure_location_id_fkey FOREIGN KEY (location_id)
    REFERENCES location (id) ON DELETE CASCADE,
  CONSTRAINT location_closure_days_check
    CHECK (NOT isempty(days) AND NOT lower_inf(days) AND NOT upper_inf(days)),
  CONSTRAINT location_closure_no_overlap EXCLUDE USING gist (location_id WITH =, days WITH &&)
);

-- Barber days off have no reason (G-9).
CREATE TABLE barber_time_off (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  barber_id uuid NOT NULL,
  days daterange NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT barber_time_off_pkey PRIMARY KEY (id),
  CONSTRAINT barber_time_off_barber_id_fkey FOREIGN KEY (barber_id)
    REFERENCES barber (id) ON DELETE CASCADE,
  CONSTRAINT barber_time_off_days_check
    CHECK (NOT isempty(days) AND NOT lower_inf(days) AND NOT upper_inf(days)),
  CONSTRAINT barber_time_off_no_overlap EXCLUDE USING gist (barber_id WITH =, days WITH &&)
);

CREATE TRIGGER opening_hours_set_updated_at BEFORE UPDATE ON opening_hours
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER shift_template_set_updated_at BEFORE UPDATE ON shift_template
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER shift_exception_set_updated_at BEFORE UPDATE ON shift_exception
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER location_closure_set_updated_at BEFORE UPDATE ON location_closure
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER barber_time_off_set_updated_at BEFORE UPDATE ON barber_time_off
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
