-- ============================================================
-- 082: voice control
--
-- The agent of the account's own ElevenLabs workspace that talks to the
-- team and moves the screen. It is created from Settings and reads only:
-- it cannot write to a customer, place a call or change anything.
-- ============================================================

ALTER TABLE voice_configs ADD COLUMN IF NOT EXISTS control_agent_id text;
