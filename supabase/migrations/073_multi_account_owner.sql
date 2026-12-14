-- ============================================================
-- 073_multi_account_owner.sql
--
-- One person, several business accounts.
--
-- Until now an owner had exactly one account (a unique index on
-- accounts.owner_user_id) and every user sat in exactly one account
-- (profiles.account_id). Someone who runs WhatsApp for several
-- businesses — a consultant, an agency, a salesperson with three
-- clients — needed one login per business.
--
-- The model here is deliberately small:
--
--   * An owner may OWN several accounts (the unique index goes).
--   * profiles.account_id stays the single source of truth for "the
--     account this user is acting in right now" — the ACTIVE account.
--     Every RLS policy, every `is_account_member` check and every API
--     route keeps reading it, unchanged. A user can only ever see the
--     data of one account at a time.
--   * Switching is a profile update done by a SECURITY DEFINER RPC,
--     allowed only between accounts the caller owns.
--
-- What this does NOT do: let a non-owner belong to several accounts.
-- A member's place in a shared account still lives only on their
-- profile row, so `switch_account` refuses to move someone out of an
-- account they don't own — that would silently drop the membership.
-- They can use "Leave account" first.
--
-- Additive and idempotent. The webhook and the AI agent run with the
-- service role and never look at which account its owner has open,
-- so a number keeps being answered whichever account is on screen.
-- ============================================================

-- ------------------------------------------------------------
-- 1. An owner may own more than one account.
-- ------------------------------------------------------------
DROP INDEX IF EXISTS idx_accounts_one_per_owner;
CREATE INDEX IF NOT EXISTS idx_accounts_owner_user_id
  ON accounts (owner_user_id);

-- ------------------------------------------------------------
-- 2. Create another business account.
--
-- Owner-only: someone who is a guest in a shared account has no
-- account of their own to branch from. The cap is a backstop against
-- a script in a loop, not a pricing rule — plans can lower it in the
-- app layer.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_business_account(p_name TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid      UUID := auth.uid();
  v_name     TEXT := btrim(COALESCE(p_name, ''));
  v_account  UUID;
  v_role     account_role_enum;
  v_owned    INTEGER;
  v_currency TEXT;
  v_new      UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF v_name = '' OR char_length(v_name) > 80 THEN
    RAISE EXCEPTION 'Account name must be between 1 and 80 characters'
      USING ERRCODE = '22023';
  END IF;

  -- Locking the caller's profile serialises their own requests, so two
  -- quick clicks can't both slip under the cap.
  SELECT account_id, account_role
  INTO v_account, v_role
  FROM profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF v_account IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_role <> 'owner' THEN
    RAISE EXCEPTION 'Only an account owner can create another account'
      USING ERRCODE = '42501';
  END IF;

  SELECT count(*) INTO v_owned FROM accounts WHERE owner_user_id = v_uid;
  IF v_owned >= 20 THEN
    RAISE EXCEPTION 'Account limit reached' USING ERRCODE = '54000';
  END IF;

  -- A new business usually bills in the same currency as the one the
  -- owner is working in; they can change it in Settings.
  SELECT default_currency INTO v_currency FROM accounts WHERE id = v_account;

  INSERT INTO accounts (name, owner_user_id, default_currency)
  VALUES (v_name, v_uid, COALESCE(v_currency, 'USD'))
  RETURNING id INTO v_new;

  RETURN v_new;
END;
$$;

-- ------------------------------------------------------------
-- 3. Switch the active account.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.switch_account(p_account_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     UUID := auth.uid();
  v_current UUID;
  v_role    account_role_enum;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id, account_role
  INTO v_current, v_role
  FROM profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF v_current IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_current = p_account_id THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM accounts
    WHERE id = p_account_id AND owner_user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'You can only switch to an account you own'
      USING ERRCODE = '42501';
  END IF;

  -- The account being left must be the caller's own too. A seat in
  -- someone else's account exists only on this profile row; moving the
  -- row would drop it without anyone having asked for that.
  IF v_role <> 'owner' OR NOT EXISTS (
    SELECT 1 FROM accounts
    WHERE id = v_current AND owner_user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'Leave the shared account before switching to one of your own'
      USING ERRCODE = '22023';
  END IF;

  UPDATE profiles
  SET account_id = p_account_id,
      account_role = 'owner'
  WHERE user_id = v_uid;
END;
$$;

-- ------------------------------------------------------------
-- 4. The caller's accounts, with what they need to decide where to go.
--
-- SECURITY DEFINER because RLS only shows the active account; the
-- counts are limited to accounts the caller owns (or is active in),
-- and the notification count to the caller's own rows.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_my_accounts()
RETURNS TABLE (
  id                    UUID,
  name                  TEXT,
  role                  account_role_enum,
  is_active             BOOLEAN,
  is_owner              BOOLEAN,
  whatsapp_connected    BOOLEAN,
  unread_notifications  BIGINT,
  open_conversations    BIGINT,
  waiting_conversations BIGINT,
  created_at            TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH me AS (
    SELECT p.user_id, p.account_id, p.account_role
    FROM profiles p
    WHERE p.user_id = auth.uid()
  ),
  mine AS (
    SELECT a.id,
           a.name,
           a.created_at,
           (a.owner_user_id = me.user_id) AS is_owner,
           (a.id = me.account_id)         AS is_active,
           CASE WHEN a.id = me.account_id
                THEN me.account_role
                ELSE 'owner'::account_role_enum
           END AS role
    FROM accounts a
    JOIN me ON a.owner_user_id = me.user_id OR a.id = me.account_id
  )
  SELECT m.id,
         m.name,
         m.role,
         m.is_active,
         m.is_owner,
         EXISTS (
           SELECT 1 FROM whatsapp_config w
           WHERE w.account_id = m.id AND w.status = 'connected'
         ),
         (SELECT count(*) FROM notifications n
           WHERE n.account_id = m.id
             AND n.user_id = auth.uid()
             AND n.read_at IS NULL),
         (SELECT count(*) FROM conversations c
           WHERE c.account_id = m.id AND c.status = 'open'),
         (SELECT count(*) FROM conversations c
           WHERE c.account_id = m.id AND c.unread_count > 0),
         m.created_at
  FROM mine m
  ORDER BY m.is_active DESC, m.created_at ASC;
$$;

-- ------------------------------------------------------------
-- 5. Leaving (or being removed from) a shared account.
--
-- Until now this always minted a fresh personal account, because a
-- member could not own one. Now they can: someone who owns accounts
-- and is a guest in another goes back to the oldest account they own
-- instead of collecting an empty "My account" every time. Everything
-- else is 061's function, unchanged.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.detach_member_to_personal_account(
  p_user_id UUID,
  p_account_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile_id UUID;
  v_name TEXT;
  v_email TEXT;
  v_new_account_id UUID;
BEGIN
  SELECT id, full_name, email
  INTO v_profile_id, v_name, v_email
  FROM profiles
  WHERE user_id = p_user_id
    AND account_id = p_account_id;

  IF v_profile_id IS NULL THEN
    RAISE EXCEPTION 'Target user is not a member of this account'
      USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_new_account_id
  FROM accounts
  WHERE owner_user_id = p_user_id
    AND id <> p_account_id
  ORDER BY created_at ASC, id ASC
  LIMIT 1;

  IF v_new_account_id IS NULL THEN
    INSERT INTO accounts (name, owner_user_id)
    VALUES (
      COALESCE(NULLIF(v_name, ''), v_email, 'My account'),
      p_user_id
    )
    RETURNING id INTO v_new_account_id;
  END IF;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  UPDATE conversations
  SET assigned_agent_id = NULL
  WHERE account_id = p_account_id
    AND assigned_agent_id = p_user_id;

  UPDATE deals
  SET assigned_to = NULL
  WHERE account_id = p_account_id
    AND assigned_to = v_profile_id;

  UPDATE ai_configs
  SET handoff_agent_id = NULL
  WHERE account_id = p_account_id
    AND handoff_agent_id = p_user_id;

  DELETE FROM notifications
  WHERE account_id = p_account_id
    AND user_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

ALTER FUNCTION public.detach_member_to_personal_account(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.detach_member_to_personal_account(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- 6. Grants — signed-in users only, never anon.
-- ------------------------------------------------------------
ALTER FUNCTION public.create_business_account(TEXT) OWNER TO postgres;
ALTER FUNCTION public.switch_account(UUID)          OWNER TO postgres;
ALTER FUNCTION public.list_my_accounts()            OWNER TO postgres;

REVOKE ALL ON FUNCTION public.create_business_account(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.switch_account(UUID)          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_my_accounts()            FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_business_account(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.switch_account(UUID)          TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_accounts()            TO authenticated;
