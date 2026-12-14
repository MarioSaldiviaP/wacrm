-- ============================================================
-- 077: the sales agent can alert the team by WhatsApp
--
-- When a prospect asks for a demo or for a person, the agent leaves a
-- notification in the app. That reaches someone who has the app open.
-- A salesperson on the road has WhatsApp open, not the CRM.
--
-- `ai_configs.agent_alert_phone` is a number the agent also writes to,
-- from the business's own line, using an approved utility template
-- (`aviso_equipo`). Empty = no WhatsApp alerts, which is every account
-- until someone fills it in.
--
-- `ai_team_alerts` records each attempt. It is what keeps alerts from
-- repeating for the same conversation and from running away (a daily
-- cap), and what the settings screen reads to say "last alert: sent".
--
-- Additive. Nothing changes for an account that leaves the number empty.
-- The only existing object touched is `redeem_invitation`, which gains
-- one line (section 2) so the new table counts as account data.
-- ============================================================

-- ============================================================
-- 1. The phone and the log.
-- ============================================================

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS agent_alert_phone text;

-- Digits only, country code first, no plus sign: what Meta's API takes.
ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_agent_alert_phone_shape;
ALTER TABLE ai_configs ADD CONSTRAINT ai_configs_agent_alert_phone_shape
  CHECK (agent_alert_phone IS NULL OR agent_alert_phone ~ '^[0-9]{8,15}$');

CREATE TABLE IF NOT EXISTS ai_team_alerts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Kept when the conversation is deleted: the count for the daily cap
  -- must not drop because a thread was removed.
  conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL,
  -- The notification type that caused it (ai_agent_demo, …).
  kind            text NOT NULL,
  -- 'sent' means Meta accepted it. Meta reports some failures later
  -- (no payment method, for one); the webhook then flips the row to
  -- 'failed' through `message_id`.
  status          text NOT NULL CHECK (status IN ('sent', 'failed')),
  -- Meta's id for the message, to match that later report.
  message_id      text,
  -- Meta's reason when it failed. Never the message text.
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_team_alerts_account_created
  ON ai_team_alerts (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_team_alerts_conversation_created
  ON ai_team_alerts (conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_team_alerts_message
  ON ai_team_alerts (account_id, message_id) WHERE message_id IS NOT NULL;

ALTER TABLE ai_team_alerts ENABLE ROW LEVEL SECURITY;

-- Read-only for the people who can change the agent. Rows are written
-- by the server (service role) alone: no insert, update or delete
-- policy exists, so no client can add or erase a record of an alert.
DROP POLICY IF EXISTS ai_team_alerts_select ON ai_team_alerts;
CREATE POLICY ai_team_alerts_select ON ai_team_alerts FOR SELECT
  USING (is_account_member(account_id, 'admin'));

REVOKE ALL ON ai_team_alerts FROM anon;
REVOKE ALL ON ai_team_alerts FROM authenticated;
GRANT SELECT ON ai_team_alerts TO authenticated;
GRANT ALL ON ai_team_alerts TO service_role;

-- ============================================================
-- 2. redeem_invitation — count team alerts as account data.
--
-- Accepting an invitation deletes the caller's own empty account and
-- refuses when that account holds data. `ai_team_alerts` is a new
-- account-scoped table, so it joins the list. The rest of the function
-- is unchanged from migration 074.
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
    UNION ALL SELECT 1 FROM ai_setup_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_team_alerts WHERE account_id = v_old_account_id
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
