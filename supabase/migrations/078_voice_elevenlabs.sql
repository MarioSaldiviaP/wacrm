-- ============================================================
-- 078: voice (ElevenLabs)
--
-- `voice_configs` connects an account to its own ElevenLabs workspace:
-- the API key, the secret that signs the post-call webhook, the agent
-- and number used to call, and what to do when a call ends.
-- `voice_calls` is the call history the contact card shows.
--
-- Additive. Nothing changes for an account with no row in
-- `voice_configs`. Outgoing calls, transcription and voice notes each
-- have their own switch and all start off.
-- ============================================================

-- ============================================================
-- 1. Configuration. One row per account.
-- ============================================================

CREATE TABLE IF NOT EXISTS voice_configs (
  -- Also the address of the account's webhook: /api/voice/webhook/<id>.
  -- Not a secret; the signature is what proves who is calling.
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id         uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  -- Both encrypted with ENCRYPTION_KEY, like every other credential.
  api_key            text,
  webhook_secret     text,
  agent_id           text,
  phone_number_id    text,
  -- Tag put on the contact when a call ends with them accepting a
  -- WhatsApp. Adding it starts any `tag_added` sequence.
  completed_tag_id   uuid REFERENCES tags(id) ON DELETE SET NULL,
  outbound_enabled   boolean NOT NULL DEFAULT false,
  transcribe_enabled boolean NOT NULL DEFAULT false,
  -- Voice for notes written in the inbox. Empty = the button is hidden.
  note_voice_id      text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- Server only. The row holds credentials, so no client reads it, not
-- even encrypted; the settings screen goes through /api/voice/config.
ALTER TABLE voice_configs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON voice_configs FROM anon;
REVOKE ALL ON voice_configs FROM authenticated;
GRANT ALL ON voice_configs TO service_role;

-- ============================================================
-- 2. Calls.
-- ============================================================

CREATE TABLE IF NOT EXISTS voice_calls (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Deleting a contact deletes what they said on the phone with it.
  contact_id      uuid REFERENCES contacts(id) ON DELETE CASCADE,
  -- ElevenLabs' id. One row per call, however often it is delivered.
  conversation_id text NOT NULL,
  agent_name      text,
  direction       text NOT NULL DEFAULT 'outbound'
                  CHECK (direction IN ('inbound', 'outbound')),
  phone           text,
  status          text NOT NULL CHECK (status IN ('started', 'done', 'failed')),
  failure_reason  text,
  duration_secs   integer,
  summary         text,
  -- [{ "role": "agent" | "user", "text": "…", "at": seconds }]
  transcript      jsonb NOT NULL DEFAULT '[]'::jsonb,
  has_audio       boolean NOT NULL DEFAULT false,
  -- Did the person accept a WhatsApp? null = the agent did not say.
  accepts_whatsapp boolean,
  -- Who pressed "Call". Null for calls started elsewhere.
  started_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  started_at      timestamptz NOT NULL DEFAULT now(),
  -- Set once the call's effects (the tag) ran, so a repeated delivery
  -- never starts a sequence twice.
  processed_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, conversation_id)
);

CREATE INDEX IF NOT EXISTS idx_voice_calls_contact_started
  ON voice_calls (contact_id, started_at DESC);

ALTER TABLE voice_calls ENABLE ROW LEVEL SECURITY;

-- Read-only for the team; rows are written by the server alone.
DROP POLICY IF EXISTS voice_calls_select ON voice_calls;
CREATE POLICY voice_calls_select ON voice_calls FOR SELECT
  USING (is_account_member(account_id));

REVOKE ALL ON voice_calls FROM anon;
REVOKE ALL ON voice_calls FROM authenticated;
GRANT SELECT ON voice_calls TO authenticated;
GRANT ALL ON voice_calls TO service_role;

-- ============================================================
-- 3. redeem_invitation: both tables count as account data. The rest
-- of the function is unchanged from migration 077.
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
    UNION ALL SELECT 1 FROM voice_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM voice_calls WHERE account_id = v_old_account_id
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
