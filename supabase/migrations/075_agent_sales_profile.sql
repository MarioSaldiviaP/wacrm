-- ============================================================
-- 075_agent_sales_profile.sql
--
-- Each account's agent qualifies prospects its own way.
--
-- Until now every agent scored a prospect on the same six signals,
-- written for a company that sells to other companies and closes on a
-- demo. A dental clinic or a real-estate office has other signals and
-- another "next step".
--
--   1. ai_configs.agent_profile
--        { stepLabel, nextStep, sellsTo, signals: [{ key, label, points }] }
--        NULL = the built-in signals — every existing account keeps
--        behaving exactly as before.
--   2. ai_setup_runs.previous_agent_profile
--        What `agent_profile` held before automatic setup replaced it,
--        so undoing a setup puts the qualification back along with the
--        script.
--
-- Additive: two nullable columns, no data touched.
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS agent_profile jsonb;

-- An object or nothing, and small: it travels to the model on every
-- turn as tool descriptions. The app re-normalises it on load anyway.
ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_agent_profile_shape;
ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_agent_profile_shape CHECK (
    agent_profile IS NULL
    OR (
      jsonb_typeof(agent_profile) = 'object'
      AND octet_length(agent_profile::text) <= 8000
    )
  );

ALTER TABLE ai_setup_runs
  ADD COLUMN IF NOT EXISTS previous_agent_profile jsonb;
