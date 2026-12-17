-- Technician app sessions: long-lived, revocable, one active phone per technician.
-- A session ends on sign out, deactivation (checked live against users), or sign-in on another phone.

CREATE TABLE IF NOT EXISTS technician_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_label TEXT,
  app_version TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_technician_sessions_one_active
  ON technician_sessions (user_id)
  WHERE revoked_at IS NULL;
