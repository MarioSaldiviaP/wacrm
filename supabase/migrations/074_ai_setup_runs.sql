-- ============================================================
-- 074_ai_setup_runs.sql
--
-- Automatic setup ("preconfiguración"): the account gives its website,
-- the app reads a handful of its public pages and proposes a business
-- profile, a script for the AI agent and knowledge-base documents.
-- Nothing reaches the agent until an admin reviews and applies it.
--
-- One row per sweep. It holds what was read, what was proposed, and —
-- once applied — the script it replaced and the documents it created,
-- so applying can be undone.
--
-- Additive: one new table. The only existing object touched is
-- `redeem_invitation`, which gains one line (section 2) so the new
-- table counts as account data, like every other account-scoped table.
-- ============================================================

CREATE TABLE IF NOT EXISTS ai_setup_runs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Where the sweep started; null when it ran on pasted notes alone.
  source_url       text,
  -- Notes the owner pasted (price list, bio, catalogue).
  extra_text       text NOT NULL DEFAULT '',
  -- scanned  → pages read
  -- profiled → business profile built
  -- ready    → script written, waiting for review
  -- applied  → script and/or documents in use
  status           text NOT NULL DEFAULT 'scanned'
                     CHECK (status IN ('scanned', 'profiled', 'ready', 'applied')),
  site_title       text NOT NULL DEFAULT '',
  -- [{ url, title, topic, chars, ok, note }]
  pages            jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Contact details found in the markup: { phones, emails, whatsapp, socials }
  contacts         jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- The text read from the site, as sent to the model.
  corpus           text NOT NULL DEFAULT '',
  profile          jsonb,
  script           text,
  -- Set when applied. `previous_script` is what the agent used before
  -- (null = it had none), kept so "undo" can put it back.
  applied_script   boolean NOT NULL DEFAULT false,
  previous_script  text,
  applied_doc_ids  uuid[] NOT NULL DEFAULT '{}',
  applied_at       timestamptz,
  applied_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Token usage per model step: { profile: {...}, script: {...} }
  usage            jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_setup_runs_account_created
  ON ai_setup_runs (account_id, created_at DESC);

ALTER TABLE ai_setup_runs ENABLE ROW LEVEL SECURITY;

-- Settings-class data: the people who can change the agent (admin+)
-- are the ones who can see and run its setup.
DROP POLICY IF EXISTS ai_setup_runs_select ON ai_setup_runs;
CREATE POLICY ai_setup_runs_select ON ai_setup_runs FOR SELECT
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_setup_runs_insert ON ai_setup_runs;
CREATE POLICY ai_setup_runs_insert ON ai_setup_runs FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_setup_runs_update ON ai_setup_runs;
CREATE POLICY ai_setup_runs_update ON ai_setup_runs FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ai_setup_runs_delete ON ai_setup_runs;
CREATE POLICY ai_setup_runs_delete ON ai_setup_runs FOR DELETE
  USING (is_account_member(account_id, 'admin'));

CREATE OR REPLACE FUNCTION public.update_ai_setup_runs_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ai_setup_runs_updated_at ON ai_setup_runs;
CREATE TRIGGER ai_setup_runs_updated_at
  BEFORE UPDATE ON ai_setup_runs
  FOR EACH ROW
  EXECUTE FUNCTION public.update_ai_setup_runs_updated_at();

REVOKE ALL ON ai_setup_runs FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_setup_runs TO authenticated;
GRANT ALL ON ai_setup_runs TO service_role;

-- ============================================================
-- 2. redeem_invitation — count setup runs as account data.
--
-- Accepting an invitation deletes the caller's own empty account and
-- refuses when that account holds data. `ai_setup_runs` is a new
-- account-scoped table, so it joins the list. Identical to 072's
-- definition apart from that one line.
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
