-- ============================================================
-- 079: what each demonstration call was for and what came of it.
--
-- Additive columns on `voice_calls`: one call is one demonstration, so
-- the record lives on the call the contact card already shows. Every
-- column is empty until the agent collected it or a teammate wrote it.
-- Row security and grants from migration 078 still apply: the team
-- reads, only the server writes.
-- ============================================================

ALTER TABLE voice_calls
  -- Written before dialing.
  ADD COLUMN IF NOT EXISTS scenario      text,
  ADD COLUMN IF NOT EXISTS objective     text,
  -- Reported by ElevenLabs when the call ends.
  ADD COLUMN IF NOT EXISTS agent_version text,
  ADD COLUMN IF NOT EXISTS answered      boolean,
  ADD COLUMN IF NOT EXISTS cost_usd      numeric,
  -- What the person said.
  ADD COLUMN IF NOT EXISTS interest      text
    CHECK (interest IN ('high', 'medium', 'low', 'none')),
  ADD COLUMN IF NOT EXISTS pain          text,
  ADD COLUMN IF NOT EXISTS questions     text,
  ADD COLUMN IF NOT EXISTS agreement     text,
  ADD COLUMN IF NOT EXISTS next_step     text,
  -- What happened afterwards.
  ADD COLUMN IF NOT EXISTS outcome       text
    CHECK (outcome IN ('meeting', 'proposal', 'won', 'lost')),
  ADD COLUMN IF NOT EXISTS case_candidate boolean NOT NULL DEFAULT false,
  -- How and when the customer agreed to be named. Empty = they did not.
  ADD COLUMN IF NOT EXISTS case_authorization text
    CHECK (btrim(case_authorization) <> '');

-- The only thing a public listing may filter on. Computed, so no code
-- path can mark a case public without the customer's authorization.
ALTER TABLE voice_calls
  ADD COLUMN IF NOT EXISTS case_public boolean
    GENERATED ALWAYS AS (case_candidate AND case_authorization IS NOT NULL) STORED;
