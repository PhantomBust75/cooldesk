-- Technician Android app: shifts, live location, job steps, tasks/expected time,
-- delay and cannot-complete reasons, photos, push tokens, app releases.
-- Everything is additive. Existing job statuses and tables are untouched.

-- Map pin and expected time on jobs (filled by the portal; the app copes when empty).
ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS expected_minutes INT;

-- Task catalog and the tasks chosen for a job. Names and minutes are copied onto the
-- job so later catalog edits never rewrite past jobs (TSK-04).
CREATE TABLE IF NOT EXISTS task_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  standard_minutes INT NOT NULL CHECK (standard_minutes > 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, name)
);

CREATE TABLE IF NOT EXISTS job_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  task_type_id UUID REFERENCES task_types(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  standard_minutes INT NOT NULL CHECK (standard_minutes > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_job_tasks_job ON job_tasks (job_id);

-- Reasons the technician can pick.
CREATE TABLE IF NOT EXISTS delay_reasons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (organization_id, label)
);

-- code is fixed (the app and the revisit rules depend on it); label is editable.
CREATE TABLE IF NOT EXISTS cannot_complete_reasons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  code TEXT NOT NULL CHECK (code IN ('parts_awaited', 'customer_unavailable', 'revisit_needed', 'other')),
  label TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (organization_id, code)
);

INSERT INTO delay_reasons (organization_id, label, sort_order)
SELECT o.id, d.label, d.sort_order
FROM organizations o
CROSS JOIN (VALUES
  ('Customer was not ready', 1),
  ('Extra work was needed', 2),
  ('Parts or tools were missing', 3),
  ('Power or site problem', 4),
  ('Other', 5)
) AS d(label, sort_order)
ON CONFLICT (organization_id, label) DO NOTHING;

INSERT INTO cannot_complete_reasons (organization_id, code, label, sort_order)
SELECT o.id, c.code, c.label, c.sort_order
FROM organizations o
CROSS JOIN (VALUES
  ('parts_awaited', 'Parts awaited', 1),
  ('customer_unavailable', 'Customer unavailable', 2),
  ('revisit_needed', 'Revisit needed', 3),
  ('other', 'Other', 4)
) AS c(code, label, sort_order)
ON CONFLICT (organization_id, code) DO NOTHING;

-- Weekly working hours. A missing row means no schedule has been entered for that day.
CREATE TABLE IF NOT EXISTS technician_work_hours (
  technician_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  weekday SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6), -- 0 = Sunday
  start_time TIME,
  end_time TIME,
  is_day_off BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (technician_id, weekday),
  CHECK (is_day_off OR (start_time IS NOT NULL AND end_time IS NOT NULL AND end_time > start_time))
);

-- Shifts. Location is collected only while a shift is open (LOC-02).
CREATE TABLE IF NOT EXISTS technician_shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  technician_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  ended_automatically BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_technician_shifts_one_open
  ON technician_shifts (technician_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_technician_shifts_recent
  ON technician_shifts (technician_id, started_at DESC);

CREATE TABLE IF NOT EXISTS technician_locations (
  id BIGSERIAL PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  technician_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shift_id UUID NOT NULL REFERENCES technician_shifts(id) ON DELETE CASCADE,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  accuracy_m REAL,
  recorded_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (technician_id, recorded_at)
);
CREATE INDEX IF NOT EXISTS idx_technician_locations_recorded
  ON technician_locations (organization_id, recorded_at);

CREATE TABLE IF NOT EXISTS technician_last_location (
  technician_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  shift_id UUID REFERENCES technician_shifts(id) ON DELETE SET NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL
);

-- Each tap on a step button: time and place at the moment of the tap (APP-21).
-- Steps are kept per technician so a reassigned job keeps each person's history.
CREATE TABLE IF NOT EXISTS job_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  technician_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  client_action_id TEXT NOT NULL,
  step TEXT NOT NULL CHECK (step IN ('on_the_way', 'arrived', 'work_started', 'completed', 'cannot_complete')),
  recorded_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  accuracy_m REAL,
  distance_from_pin_m INT,
  far_from_pin BOOLEAN,
  delay_reason_id UUID REFERENCES delay_reasons(id) ON DELETE SET NULL,
  cannot_complete_reason_id UUID REFERENCES cannot_complete_reasons(id) ON DELETE SET NULL,
  note TEXT,
  status_before TEXT,
  status_after TEXT,
  snapshot JSONB,
  undone_at TIMESTAMPTZ,
  UNIQUE (organization_id, client_action_id)
);
CREATE INDEX IF NOT EXISTS idx_job_steps_job_tech
  ON job_steps (job_id, technician_id, recorded_at);

CREATE TABLE IF NOT EXISTS job_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  technician_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  client_photo_id TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INT NOT NULL,
  taken_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, client_photo_id)
);
CREATE INDEX IF NOT EXISTS idx_job_photos_job ON job_photos (job_id);

-- One phone per technician, so one push token per technician.
CREATE TABLE IF NOT EXISTS technician_devices (
  technician_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_label TEXT,
  fcm_token TEXT NOT NULL,
  app_version TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Push outbox: technician notifications are sent to the phone once, then stamped here.
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS pushed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_notifications_push_pending
  ON notifications (created_at)
  WHERE pushed_at IS NULL AND recipient_user_id IS NOT NULL;

-- Published APK versions. min_supported_code blocks versions that would break data (APP-41).
CREATE TABLE IF NOT EXISTS app_releases (
  id SERIAL PRIMARY KEY,
  platform TEXT NOT NULL DEFAULT 'android',
  version_code INT NOT NULL,
  version_name TEXT NOT NULL,
  min_supported_code INT NOT NULL DEFAULT 1,
  apk_url TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (platform, version_code)
);
