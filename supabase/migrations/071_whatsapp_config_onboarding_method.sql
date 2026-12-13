-- How the number was connected, and whether the one-time WhatsApp
-- Business app sync was requested.
--
--   manual           — Phone Number ID + WABA ID + token typed into
--                      Settings → WhatsApp (the only path before this).
--   embedded_signup  — Meta's Embedded Signup popup, new Cloud API number.
--   coexistence      — Embedded Signup's WhatsApp Business app flow (QR
--                      scan): the number keeps working on the phone, and
--                      messages sent there arrive as smb_message_echoes.
--
-- Server-only like the rest of the row's identity columns (migration
-- 067 revoked INSERT/UPDATE from clients), so no grant changes here.
ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS onboarding_method TEXT NOT NULL DEFAULT 'manual'
    CHECK (onboarding_method IN ('manual', 'embedded_signup', 'coexistence'));

-- Meta allows the contacts + history sync (POST /{phone}/smb_app_data)
-- once per onboarding, within 24 hours of it. Stamped when requested so
-- a later save never asks twice.
ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS coexistence_sync_requested_at TIMESTAMPTZ;
