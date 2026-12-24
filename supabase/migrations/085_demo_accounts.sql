-- ============================================================
-- 085: demo accounts by industry
--
-- `accounts.demo_world` marks an account that was born as a demo, and
-- says which made-up business it shows. It is set when the account is
-- created and never changes: a real account can't become a demo (and be
-- emptied), and a demo can't become real (and start sending).
--
-- A demo account sends nothing: it can't hold any of the credentials
-- every way out needs (WhatsApp, voice, AI, webhooks, API keys).
--
-- Additive. Nothing changes for an account without `demo_world`.
-- Apply it BEFORE the code that reads the column.
-- ============================================================

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS demo_world text;

-- One demo per owner and industry. Real accounts hold null, which never collides.
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_demo_world
  ON accounts (owner_user_id, demo_world);

CREATE OR REPLACE FUNCTION public.keep_demo_world()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.demo_world IS DISTINCT FROM OLD.demo_world THEN
    RAISE EXCEPTION 'demo_world is set when the account is created and never changes'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS accounts_keep_demo_world ON accounts;
CREATE TRIGGER accounts_keep_demo_world
  BEFORE UPDATE OF demo_world ON accounts
  FOR EACH ROW EXECUTE FUNCTION keep_demo_world();

-- ------------------------------------------------------------
-- No credentials for a demo account, whoever writes them.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refuse_demo_account()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM accounts WHERE id = NEW.account_id AND demo_world IS NOT NULL) THEN
    RAISE EXCEPTION 'A demo account sends nothing: it can''t hold a row in %', TG_TABLE_NAME
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['whatsapp_config', 'voice_configs', 'ai_configs', 'webhook_endpoints', 'api_keys'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS refuse_demo_account ON %I', tbl);
    EXECUTE format(
      'CREATE TRIGGER refuse_demo_account BEFORE INSERT OR UPDATE OF account_id ON %I
         FOR EACH ROW EXECUTE FUNCTION refuse_demo_account()', tbl);
  END LOOP;
END $$;

-- ------------------------------------------------------------
-- Empties a demo account and fills it again, all or nothing.
-- `p_rows`: { table: [row, …] }, every row of a table with the same keys
-- (see src/lib/demo/world.ts). Server only.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refill_demo_account(p_account_id uuid, p_rows jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  tbl  text;
  cols text;
BEGIN
  -- The only thing that stands between this and a real client's data.
  PERFORM 1 FROM accounts WHERE id = p_account_id AND demo_world IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not a demo account' USING ERRCODE = '42501';
  END IF;

  FOREACH tbl IN ARRAY ARRAY[
    'voice_calls', 'care_items', 'deals', 'conversations', 'contacts', 'tags', 'custom_fields',
    'pipelines', 'ai_knowledge_documents', 'quick_replies', 'message_templates', 'broadcasts',
    'flows', 'automations', 'ai_agent_actions'
  ] LOOP
    EXECUTE format('DELETE FROM %I WHERE account_id = $1', tbl) USING p_account_id;
  END LOOP;

  -- Parents first.
  FOREACH tbl IN ARRAY ARRAY[
    'tags', 'contacts', 'contact_tags', 'customer_care', 'pipelines', 'pipeline_stages',
    'conversations', 'messages', 'deals', 'care_items', 'voice_calls', 'ai_knowledge_documents',
    'quick_replies', 'message_templates', 'broadcasts', 'broadcast_recipients', 'automations', 'automation_steps', 'automation_logs',
    'notifications'
  ] LOOP
    -- Handing out the chats leaves a notice for each one: those go too.
    IF tbl = 'notifications' THEN
      DELETE FROM notifications WHERE account_id = p_account_id;
    END IF;
    CONTINUE WHEN COALESCE(jsonb_array_length(p_rows -> tbl), 0) = 0;
    SELECT string_agg(quote_ident(k), ', ') INTO cols FROM jsonb_object_keys(p_rows -> tbl -> 0) k;
    EXECUTE format(
      'INSERT INTO %1$I (%2$s) SELECT %2$s FROM jsonb_populate_recordset(NULL::%1$I, $1)', tbl, cols
    ) USING p_rows -> tbl;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.refill_demo_account(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refill_demo_account(uuid, jsonb) TO service_role;

-- ------------------------------------------------------------
-- The caller's businesses: a demo shows up only while it is open.
-- The rest of the function is unchanged from migration 073.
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
    -- A demo is entered from its own menu; it isn't one of the owner's businesses.
    WHERE a.demo_world IS NULL OR a.id = me.account_id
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
