-- ============================================================
-- 076: a cron secret the database keeps for itself
--
-- Waits in automations ("three hours later, write again") and flow
-- timeouts only move when something calls /api/automations/cron and
-- /api/flows/cron on a schedule, proving itself with a shared secret.
-- Until now that secret had to be invented by a person and pasted in
-- two places (the app's environment and whatever does the calling).
--
-- This table holds one secret, generated here. A pg_cron job in the
-- same database reads it and sends it with each call; the endpoints
-- read it with the service role and compare (src/lib/cron/auth.ts).
-- Nobody has to see it or copy it.
--
-- The schedule itself is NOT created here — it names the deployment's
-- address, and pg_cron / pg_net are not on every Postgres. See
-- docs/sequences.md for the three statements that switch it on.
--
-- Additive and inert: a deployment that never schedules the job, or
-- keeps using AUTOMATION_CRON_SECRET, behaves exactly as before.
-- ============================================================

CREATE TABLE IF NOT EXISTS app_cron_secret (
  -- One row, ever: the primary key can only be TRUE.
  id         boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Two random UUIDs back to back: 244 random bits, hex.
  secret     text NOT NULL
             DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
             CHECK (char_length(secret) >= 32),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Row level security with no policy at all: signed-in users and the
-- public key read nothing. The service role (the app's server) and the
-- database owner (the pg_cron job) are not subject to it.
ALTER TABLE app_cron_secret ENABLE ROW LEVEL SECURITY;

-- Migration 064 grants every new public table to `authenticated` by
-- default. Take that back here: this is the one table no client may
-- touch, policy or no policy.
REVOKE ALL ON TABLE app_cron_secret FROM PUBLIC;
REVOKE ALL ON TABLE app_cron_secret FROM anon, authenticated;
GRANT SELECT ON TABLE app_cron_secret TO service_role;

INSERT INTO app_cron_secret DEFAULT VALUES ON CONFLICT (id) DO NOTHING;
