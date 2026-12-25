-- ============================================================
-- 090: visits that look after themselves
--
-- A visit is a `care_items` row of kind 'visit'. Once it has a day, an
-- hour and somebody who receives the customer, the server confirms it,
-- reminds the customer, asks how it went and, when nobody says, phones
-- the salesperson and then the customer. What was learned stays on it.
--
-- Every step leaves its own mark and is taken once: whoever writes the
-- mark first is the one who does it (src/lib/visits/run.ts).
--
-- Additive, and off for every account until an admin turns it on:
-- `accounts.visits_on` for the messages, `voice_configs.visit_calls` for
-- the phone calls. Apply it BEFORE the code that reads the columns.
-- ============================================================

-- Who was phoned when it wasn't a customer: such a call has no contact.
ALTER TABLE voice_calls ADD COLUMN IF NOT EXISTS callee text;

ALTER TABLE care_items
  ADD COLUMN IF NOT EXISTS starts_at          timestamptz,
  -- Who receives the customer, and where to reach them.
  ADD COLUMN IF NOT EXISTS seller             text,
  ADD COLUMN IF NOT EXISTS seller_phone       text CHECK (seller_phone ~ '^\+[0-9]{8,15}$'),
  -- One mark per step.
  ADD COLUMN IF NOT EXISTS confirmed_at       timestamptz,
  ADD COLUMN IF NOT EXISTS reminded_at        timestamptz,
  ADD COLUMN IF NOT EXISTS asked_at           timestamptz,
  ADD COLUMN IF NOT EXISTS seller_called_at   timestamptz,
  ADD COLUMN IF NOT EXISTS customer_called_at timestamptz,
  -- When the customer said they are going.
  ADD COLUMN IF NOT EXISTS attending_at       timestamptz,
  -- The last step that could not be done and why, as '<step>:<why>'.
  ADD COLUMN IF NOT EXISTS problem            text,
  -- What came of it, why, and who said so.
  ADD COLUMN IF NOT EXISTS outcome            text
    CHECK (outcome IN ('interested', 'thinking', 'declined', 'no_show', 'cancelled', 'no_answer')),
  ADD COLUMN IF NOT EXISTS outcome_note       text,
  ADD COLUMN IF NOT EXISTS outcome_by         text
    CHECK (outcome_by IN ('customer', 'seller', 'team')),
  -- The last call about it. One call to a salesperson can cover several
  -- visits. Deferred: the demo writes the visits before the calls.
  ADD COLUMN IF NOT EXISTS call_id            uuid
    REFERENCES voice_calls(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;

-- The ones the clock still has something to do with.
CREATE INDEX IF NOT EXISTS idx_care_items_visits
  ON care_items (account_id, starts_at)
  WHERE kind = 'visit' AND status = 'doing' AND outcome IS NULL;
CREATE INDEX IF NOT EXISTS idx_care_items_call ON care_items (call_id) WHERE call_id IS NOT NULL;

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS visits_on boolean NOT NULL DEFAULT false;

ALTER TABLE voice_configs
  ADD COLUMN IF NOT EXISTS visit_calls    boolean NOT NULL DEFAULT false,
  -- The agent of the account's own ElevenLabs workspace that makes them.
  ADD COLUMN IF NOT EXISTS visit_agent_id text;

-- ------------------------------------------------------------
-- Moving the card says it too: a deal that reaches the stage where the
-- visit already happened starts the follow-up, whoever moved it.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.visit_from_deal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.contact_id IS NULL OR NEW.status <> 'open'
     OR NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.account_id AND visits_on)
     OR NOT EXISTS (
       SELECT 1 FROM pipeline_stages
       WHERE id = NEW.stage_id
         -- The same names as VISIT_STAGE.made (src/lib/visits/plan.ts).
         AND name ~* '(^|[^[:alpha:]])visit(ó|o|ou|ed)($|[^[:alpha:]])|visita (realizada|hecha|feita)|visit (made|done)|방문 완료'
     )
  THEN
    RETURN NEW;
  END IF;

  UPDATE care_items
  SET status = 'doing',
      starts_at = LEAST(COALESCE(starts_at, now()), now()),
      confirmed_at = COALESCE(confirmed_at, now()),
      due_at = NULL
  WHERE contact_id = NEW.contact_id AND kind = 'visit' AND status <> 'done';

  -- Nobody had written the visit down. One closed these days is the same one.
  IF NOT FOUND AND NOT EXISTS (
    SELECT 1 FROM care_items
    WHERE contact_id = NEW.contact_id AND kind = 'visit' AND COALESCE(starts_at, done_at) > now() - interval '30 days'
  ) THEN
    INSERT INTO care_items (account_id, contact_id, kind, title, status, starts_at, confirmed_at)
    VALUES (NEW.account_id, NEW.contact_id, 'visit', NEW.title, 'doing', now(), now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS deals_visit_made ON deals;
CREATE TRIGGER deals_visit_made
  AFTER UPDATE OF stage_id ON deals
  FOR EACH ROW WHEN (OLD.stage_id IS DISTINCT FROM NEW.stage_id)
  EXECUTE FUNCTION visit_from_deal();
