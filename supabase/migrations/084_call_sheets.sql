-- ============================================================
-- 084: the sheet a call leaves for its client
--
-- After a call the account can share one page with the person who took
-- it: what was said, what it means for their process and what comes
-- next. It opens at /r/<slug> with an email and a 4-digit PIN sent to
-- it, and everybody who opens it stays in the CRM as a contact.
--
-- Nobody signs in to Supabase to read a sheet: the server checks its own
-- signed cookie and reads with the service role. So these tables only
-- need to be readable by the account's members; every write goes through
-- the API.
-- ============================================================

-- A recording kept here instead of at the voice provider.
ALTER TABLE voice_calls ADD COLUMN IF NOT EXISTS audio_path text;

CREATE TABLE IF NOT EXISTS call_sheets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  call_id uuid UNIQUE REFERENCES voice_calls(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{8,80}$'),
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  -- The link opens nothing until somebody of the account says so.
  live boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_call_sheets_account ON call_sheets (account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sheet_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sheet_id uuid NOT NULL REFERENCES call_sheets(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '%_@_%' AND length(email) <= 254),
  name text CHECK (length(name) <= 120),
  phone text CHECK (length(phone) <= 40),
  -- `owner` is who took the call; everybody else came through a share.
  role text NOT NULL DEFAULT 'guest' CHECK (role IN ('owner', 'guest')),
  invited_by uuid REFERENCES sheet_people(id) ON DELETE SET NULL,
  -- The recording is somebody's voice: a guest hears it only when the
  -- person who shared the sheet chose to include it.
  hears boolean NOT NULL DEFAULT false,
  contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  answers jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(answers) = 'object'),
  wants_own boolean NOT NULL DEFAULT false,
  entered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sheet_id, email)
);

-- The PIN in force for each person, as a keyed hash. It has no policy on
-- purpose: only the service role reads it.
CREATE TABLE IF NOT EXISTS sheet_pins (
  person_id uuid PRIMARY KEY REFERENCES sheet_people(id) ON DELETE CASCADE,
  hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  tries smallint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sheet_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sheet_id uuid NOT NULL REFERENCES call_sheets(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  person_id uuid REFERENCES sheet_people(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('pin', 'entered', 'listened', 'shared', 'answered', 'wants')),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sheet_events_sheet ON sheet_events (sheet_id, kind, at DESC);
CREATE INDEX IF NOT EXISTS idx_sheet_events_person ON sheet_events (person_id, kind, at DESC);

ALTER TABLE call_sheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE sheet_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE sheet_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE sheet_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS call_sheets_select ON call_sheets;
CREATE POLICY call_sheets_select ON call_sheets FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS sheet_people_select ON sheet_people;
CREATE POLICY sheet_people_select ON sheet_people FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS sheet_events_select ON sheet_events;
CREATE POLICY sheet_events_select ON sheet_events FOR SELECT USING (is_account_member(account_id));

-- Members read; only the server writes, and only it sees the PINs.
REVOKE ALL ON call_sheets, sheet_people, sheet_pins, sheet_events FROM anon, authenticated;
GRANT SELECT ON call_sheets, sheet_people, sheet_events TO authenticated;
GRANT ALL ON call_sheets, sheet_people, sheet_pins, sheet_events TO service_role;

-- Recordings, private: the server hands out short-lived links.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('call-audio', 'call-audio', false, 26214400, ARRAY['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg', 'audio/webm'])
ON CONFLICT (id) DO NOTHING;

-- Somebody opened a sheet for the first time. The notice leads to its call.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS call_id uuid REFERENCES voice_calls(id) ON DELETE CASCADE;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'ai_agent_handoff', 'ai_agent_demo', 'ai_agent_hot_lead', 'sheet_opened'));

-- redeem_invitation: the three tables count as account data. The rest of
-- the function is unchanged from migration 081.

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
    UNION ALL SELECT 1 FROM customer_care WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM care_items WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM call_sheets WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sheet_people WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sheet_events WHERE account_id = v_old_account_id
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
