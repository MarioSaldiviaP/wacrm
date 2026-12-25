-- ============================================================
-- 091: ERP connection
--
-- `erp_connections` links an account to its ERP (Random or SAP Business
-- One). Products and customers are copied here on a schedule, so the
-- agent finds them in our database and never waits for the ERP to list
-- its catalogue. `erp_orders` is every order the agent quoted and what
-- became of it.
--
-- Replaces 080_erp_connection.sql, which was written on another branch
-- and never applied to any database.
--
-- Additive. Nothing changes for an account with no enabled row here.
-- Orders are not written to the ERP until `write_orders` is turned on:
-- until then a person enters each one. Apply it BEFORE the code that
-- reads the tables. It can be run twice.
-- ============================================================

CREATE TABLE IF NOT EXISTS erp_connections (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  provider     text NOT NULL CHECK (provider IN ('random', 'sap_b1')),
  base_url     text NOT NULL,
  -- Encrypted with ENCRYPTION_KEY, like every other credential.
  token        text NOT NULL,
  settings     jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled      boolean NOT NULL DEFAULT false,
  write_orders boolean NOT NULL DEFAULT false,
  -- The one price list the catalogue below holds.
  price_list   text,
  synced_at    timestamptz,
  sync_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS erp_products (
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  code        text NOT NULL,
  name        text NOT NULL,
  unit        text NOT NULL,
  -- 0 = not on that list. In SAP a customer may still have a price for it.
  net_price   numeric NOT NULL,
  stock       numeric,
  -- Name and code, lower case and without accents.
  search_text text NOT NULL,
  synced_at   timestamptz NOT NULL,
  PRIMARY KEY (account_id, code)
);

CREATE TABLE IF NOT EXISTS erp_customers (
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  code        text NOT NULL,
  name        text NOT NULL,
  tax_id      text,
  -- Nine national digits. Not unique: two customers may share a phone,
  -- and then the agent recognises neither.
  phone       text,
  price_lists text[] NOT NULL DEFAULT '{}',
  synced_at   timestamptz NOT NULL,
  PRIMARY KEY (account_id, code)
);

CREATE INDEX IF NOT EXISTS idx_erp_customers_phone
  ON erp_customers (account_id, phone);

CREATE TABLE IF NOT EXISTS erp_orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  -- Whose order it is, so their file can show it.
  contact_id      uuid REFERENCES contacts(id) ON DELETE SET NULL,
  -- The ERP it was quoted in: the connection may change to another one.
  provider        text NOT NULL,
  -- Travels inside the ERP document, so an order whose answer got lost
  -- can be looked up there.
  reference       text NOT NULL UNIQUE,
  status          text NOT NULL DEFAULT 'quoted' CHECK (status IN (
                    'quoted', 'replaced', 'review', 'sending', 'created', 'rejected', 'unknown')),
  customer_code   text NOT NULL,
  lines           jsonb NOT NULL,
  net_total       numeric NOT NULL,
  number          text,
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_erp_orders_conversation
  ON erp_orders (conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_orders_contact
  ON erp_orders (contact_id, created_at DESC);

-- The connection holds a credential: server only.
ALTER TABLE erp_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erp_connections FROM anon;
REVOKE ALL ON erp_connections FROM authenticated;
GRANT ALL ON erp_connections TO service_role;

-- It is also a way out, so a demo account can't hold one: the same guard
-- migration 085 puts on every other credential.
DROP TRIGGER IF EXISTS refuse_demo_account ON erp_connections;
CREATE TRIGGER refuse_demo_account BEFORE INSERT OR UPDATE OF account_id ON erp_connections
  FOR EACH ROW EXECUTE FUNCTION refuse_demo_account();

-- The rest is read by the team and written by the server alone.
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['erp_products', 'erp_customers', 'erp_orders'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', tbl || '_select', tbl);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (is_account_member(account_id))', tbl || '_select', tbl);
    EXECUTE format('REVOKE ALL ON %I FROM anon', tbl);
    EXECUTE format('REVOKE ALL ON %I FROM authenticated', tbl);
    EXECUTE format('GRANT SELECT ON %I TO authenticated', tbl);
    EXECUTE format('GRANT ALL ON %I TO service_role', tbl);
  END LOOP;
END $$;

-- redeem_invitation: the four tables count as account data. The rest of
-- the function is unchanged from migration 084.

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
    UNION ALL SELECT 1 FROM erp_connections WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM erp_products WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM erp_customers WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM erp_orders WHERE account_id = v_old_account_id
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
