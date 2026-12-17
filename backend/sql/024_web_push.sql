CREATE TABLE IF NOT EXISTS web_push_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  recipient_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  recipient_dealer_id UUID REFERENCES dealers(id) ON DELETE CASCADE,
  installation_id UUID NOT NULL UNIQUE,
  fcm_token TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_web_push_recipient CHECK (
    (recipient_user_id IS NOT NULL AND recipient_dealer_id IS NULL)
    OR (recipient_user_id IS NULL AND recipient_dealer_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_web_push_devices_user
  ON web_push_devices (organization_id, recipient_user_id)
  WHERE recipient_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_web_push_devices_dealer
  ON web_push_devices (organization_id, recipient_dealer_id)
  WHERE recipient_dealer_id IS NOT NULL;

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS web_pushed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_notifications_web_push_pending
  ON notifications (created_at)
  WHERE web_pushed_at IS NULL;
