-- ============================================================
-- 072_ai_sales_agent.sql — sales-agent mode for the AI assistant
--
-- The auto-reply bot (029/033) answers and, when it can't, hands the
-- thread off and goes quiet. Sales-agent mode turns it into an agent
-- that keeps the conversation going and *acts* on the CRM while it
-- talks: it saves the prospect's details, qualifies the company, logs
-- a demo request, flags questions it couldn't answer, alerts the team
-- and records opt-outs. Anthropic-only (tool use).
--
--   1. ai_configs.agent_*            — account-level switches.
--   2. conversations.ai_paused_until — the bot stands down on a thread
--                                      for a few hours after a person
--                                      on the team writes in it.
--   3. ai_agent_actions              — one row per action the agent
--                                      took; drives the "already done
--                                      in this chat" state fed back to
--                                      the model and the Activity tab.
--   4. notifications.type            — new agent-raised alert types.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- 1. Account-level settings.
--
--   agent_mode               — master switch for sales-agent mode.
--   agent_debounce_seconds   — how long to wait for the customer to
--                              finish typing a burst before answering.
--   agent_human_pause_hours  — pause on a thread after a teammate
--                              writes in it. 0 = never pause.
--   agent_pipeline_id        — where the agent files its deals. NULL =
--                              create / reuse the default sales pipeline.
--   agent_timezone           — IANA zone for the "today is…" line the
--                              model sees (demo days are relative).
-- ============================================================
ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS agent_mode boolean NOT NULL DEFAULT false;

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS agent_debounce_seconds integer NOT NULL DEFAULT 4
    CHECK (agent_debounce_seconds BETWEEN 0 AND 20);

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS agent_human_pause_hours integer NOT NULL DEFAULT 12
    CHECK (agent_human_pause_hours BETWEEN 0 AND 168);

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS agent_pipeline_id uuid REFERENCES pipelines(id) ON DELETE SET NULL;

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS agent_timezone text NOT NULL DEFAULT 'America/Santiago';

-- ============================================================
-- 2. Per-conversation pause after a human reply.
--
-- Distinct from `ai_autoreply_disabled` (sticky until someone resumes
-- the bot): this one expires by itself, so a teammate can step in for
-- one answer without having to remember to hand the thread back.
-- ============================================================
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_paused_until timestamptz;

-- A teammate wrote in the thread → pause the agent there. Done in a
-- trigger because 'agent' messages are inserted from several places
-- (the inbox, the public API, WhatsApp Business app echoes) and every
-- one of them must pause the bot. Templates are excluded: a broadcast
-- or a re-engagement template is exactly the message whose replies the
-- agent is meant to answer.
CREATE OR REPLACE FUNCTION public.ai_pause_on_human_message()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE conversations c
  SET ai_paused_until = now() + make_interval(hours => cfg.agent_human_pause_hours)
  FROM ai_configs cfg
  WHERE c.id = NEW.conversation_id
    AND cfg.account_id = c.account_id
    AND cfg.agent_mode
    AND cfg.agent_human_pause_hours > 0;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let the pause bookkeeping block a message from being saved.
  RAISE WARNING 'ai_pause_on_human_message failed for conversation %: %', NEW.conversation_id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.ai_pause_on_human_message() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.ai_pause_on_human_message() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS messages_ai_pause_on_human ON messages;
CREATE TRIGGER messages_ai_pause_on_human
  AFTER INSERT ON messages
  FOR EACH ROW
  WHEN (NEW.sender_type = 'agent' AND NEW.content_type <> 'template')
  EXECUTE FUNCTION public.ai_pause_on_human_message();

-- ============================================================
-- 3. What the agent did.
--
-- Append-only, written by the service role from the webhook. `detail`
-- is the short human-readable line shown in the Activity tab and fed
-- back to the model; `payload` keeps the raw tool input.
-- ============================================================
CREATE TABLE IF NOT EXISTS ai_agent_actions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES conversations(id) ON DELETE CASCADE,
  contact_id      uuid REFERENCES contacts(id) ON DELETE SET NULL,
  tool            text NOT NULL CHECK (tool IN (
                    'guardar_lead', 'pasar_a_humano', 'marcar_sin_respuesta',
                    'calificar', 'solicitar_demo', 'registrar_baja')),
  detail          text,
  payload         jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_agent_actions_account_created
  ON ai_agent_actions(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_agent_actions_conversation
  ON ai_agent_actions(conversation_id, created_at);

ALTER TABLE ai_agent_actions ENABLE ROW LEVEL SECURITY;

-- SELECT: any member of the account — the Activity tab is the team's
-- to-do list (demos to confirm, questions to answer).
DROP POLICY IF EXISTS ai_agent_actions_select ON ai_agent_actions;
CREATE POLICY ai_agent_actions_select ON ai_agent_actions FOR SELECT
  USING (is_account_member(account_id));

-- No INSERT/UPDATE/DELETE policies for `authenticated`: the log is
-- written exclusively by the service role and never mutated from the
-- client. Revoke the blanket table grants (064) to match.
REVOKE INSERT, UPDATE, DELETE ON ai_agent_actions FROM authenticated;
GRANT SELECT ON ai_agent_actions TO authenticated;
GRANT ALL ON ai_agent_actions TO service_role;

-- ============================================================
-- 4. Agent-raised notifications.
--
-- 027 only knew 'conversation_assigned'. The agent raises three more,
-- all pointing at a conversation, inserted by the service role.
-- ============================================================
-- Drop the existing type check whatever it is called — 027 declared it
-- inline, so its name is Postgres's choice, not ours.
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.notifications'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%conversation_assigned%'
  LOOP
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE notifications
  ADD CONSTRAINT notifications_type_check
  CHECK (type IN (
    'conversation_assigned',
    'ai_agent_handoff',
    'ai_agent_demo',
    'ai_agent_hot_lead'
  ));

-- ============================================================
-- 5. redeem_invitation — count the agent's log as account data.
--
-- Redeeming an invitation deletes the caller's old solo account, and
-- refuses when that account holds data (047). `ai_agent_actions` is a
-- new account-scoped table, so it joins the list; otherwise an account
-- whose only trace is the agent's activity would be deleted silently.
-- Identical to 047's definition apart from that one line.
-- ============================================================
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_agent_actions WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
