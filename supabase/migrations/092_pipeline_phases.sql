-- ============================================================
-- 092: what a stage means, and every time a deal changes stage
--
-- Each account names the stages of its sale in its own words. `phase` says
-- which step of one same path each of them is, so that anything can ask for
-- "whoever has a quote" in any pipeline, and a stage can be renamed freely:
--
--   listed     loaded, and nobody has talked to them yet
--   talking    they wrote, or answered
--   qualified  what they need is known
--   booked     there is a day and a time
--   quoted     they have the price
--   bought     they bought
--   returning  they bought again
--   paused     not now                 (out of the path)
--   lost       they are not going on   (out of the path)
--
-- A stage without one is on the path, and its name didn't say enough: a
-- person picks it in the pipeline's settings.
--
-- `deal_moves` keeps each change: from where, to where, when, who and why.
-- It starts the day this is applied. What happened before was never written
-- down, so it stays unsaid.
--
-- And whoever was only on a list and answers, by chat or by phone, is
-- talking: that needs nobody to move them.
--
-- Additive. Apply it BEFORE the code that reads them.
-- ============================================================

ALTER TABLE pipeline_stages ADD COLUMN IF NOT EXISTS phase text
  CHECK (phase IN ('listed', 'talking', 'qualified', 'booked', 'quoted', 'bought', 'returning', 'paused', 'lost'));

-- What a name says, in the words people use in Spanish, English and
-- Portuguese, plus the Korean ones the app itself writes. The first line
-- that matches wins. Null when it doesn't say: nothing is guessed.
-- supabase/ci/stage-phase-checks.sql holds the names it has to get right.
CREATE OR REPLACE FUNCTION public.stage_phase(stage text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    -- «Sin compra» is whom to win back in one pipeline and a no in another.
    WHEN n ~ '\m(nueva etapa|nova etapa|new stage|sin compra)\M|새 단계' THEN NULL
    WHEN n ~ '(sin|por|not|to) contact' THEN 'listed'
    WHEN n ~ 'potencia(l|is)|potential|por calificar|por qualificar' THEN 'talking'
    -- Asked for, and still owed to them.
    WHEN n ~ '\m(pidio|pidieron|pide|pediu|solicit\w*|quiere|quer|por|falta) (una? |uma? |la |el |o |a |de )?(visit|cotiz|presupuest|orcament|prop[uo]|preci|list|ofert|muestr|demo|reuni|hora|agend|confirm)'
      OR n ~ '(visita|cotizacion|presupuesto|orcamento|propuesta|proposta|precio|lista|muestra|demo|reunion|reuniao|hora)s? (pedid|solicitad)'
      OR n ~ 'pedido de (info|cotiz|preci|presup|orcament)|(quote|visit|demo|meeting) requested' THEN 'qualified'
    -- They said yes and haven't signed or paid.
    WHEN n ~ '(por|espera|esperando|pendiente|falta)( de| el| la)* (pag|firm)|(pago|firma) pendiente' THEN 'quoted'
    WHEN n ~ 'descartad|perdid|rechaz|recusad|no (calific|interesad|le interes|compr)|nao (qualific|interessad|compr)|sin interes|sem interess|\mlost\M|discard|(un|dis)qualified|not (qualified|interested)|rejected|제외' THEN 'lost'
    WHEN n ~ '\mfri[oa]s?\M|reac?tiv|recuperar|inac?tiv|dorm(id|ant)|pausa|e[nm] espera|mas adelante|dejo de comprar|\mcold\M|esfri|nurtur|on hold|보류|재접촉' THEN 'paused'
    WHEN n ~ 'repit|recompr|renov|compra seguido|recurrente|recorrente|fideli[sz]|volvio a comprar|repeat|renew' THEN 'returning'
    WHEN n ~ '\mhoras?\M' THEN 'booked'
    WHEN n ~ 'cotiz|presupuest|orcament|propuest|proposta|proposal|\mquot(e|ation)|ofert|\moffer|negocia|negotiat|en (revision|evaluacion)|\mmuestras?\M(?! (de )?interes)|reserva|contrato enviad|contract sent|precios? enviad|lista de precios' THEN 'quoted'
    WHEN n ~ 'agend|visit|reuni(on|ao)|\mdemo|\mcitas?\M|prueba de manejo|test drive|tasacion|coordinad|calient|quente|\mhot\M|booked|meeting|appointment|scheduled|데모|유망|예약' THEN 'booked'
    WHEN n ~ 'client|customer|ganad|ganh|\mwon\M|\mcompr(a|o|ou|ad[ao]s?)\M|pedido|purchase|\mpag(o|ou|ad[ao]s?)\M|\mpaid\M|\mfirm(o|ad[ao]s?)\M|\msigned\M|assinad|vendid|matricul|contratad|entregad|despachad|delivered|post ?venta|고객' THEN 'bought'
    WHEN n ~ 'calific|qualif|interes|\mtibi|\mmorn[oa]|\mwarm\M|pidi(o|eron)|pedid[ao]|solicit|busca|necesita|관심' THEN 'qualified'
    WHEN n ~ 'nuev|\mnov[oa]s?\M|\mnew\M|escribi|consult|contactad|contatad|contacted|respond|conversa|\mleads?\M|ingres|entrante|신규' THEN 'talking'
    WHEN n ~ 'prospect|\mbase\M|\mlista\M|listado|importad' THEN 'listed'
  END
  -- Lower case and without accents: people type these.
  FROM (SELECT normalize(regexp_replace(normalize(lower(stage), NFD), '[\u0300-\u036f]', '', 'g'), NFC)) AS said(n)
$$;
GRANT EXECUTE ON FUNCTION public.stage_phase(text) TO authenticated, service_role;

-- Whoever writes a stage, by hand or from code, may leave out what it means.
CREATE OR REPLACE FUNCTION public.fill_stage_phase()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.phase := COALESCE(NEW.phase, stage_phase(NEW.name));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS pipeline_stages_phase ON pipeline_stages;
CREATE TRIGGER pipeline_stages_phase
  BEFORE INSERT ON pipeline_stages
  FOR EACH ROW EXECUTE FUNCTION fill_stage_phase();

UPDATE pipeline_stages SET phase = stage_phase(name) WHERE phase IS NULL;

CREATE TABLE IF NOT EXISTS deal_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  deal_id uuid NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  -- Null: it came in here.
  from_stage_id uuid REFERENCES pipeline_stages(id) ON DELETE SET NULL,
  to_stage_id uuid REFERENCES pipeline_stages(id) ON DELETE SET NULL,
  -- What they meant then, which outlives the stages.
  from_phase text,
  to_phase text,
  -- Null: nobody of the team. The assistant, or something automatic.
  moved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- What was understood of them right then, or why they are not going on.
  why text,
  at timestamptz NOT NULL DEFAULT now(),
  -- When it was looked at to start what goes with that stage.
  acted_at timestamptz,
  -- What Meta was told of it. Null: nobody has looked yet. Empty: there was nothing to tell.
  told text[]
);
CREATE INDEX IF NOT EXISTS deal_moves_deal ON deal_moves (deal_id, at);
CREATE INDEX IF NOT EXISTS deal_moves_new ON deal_moves (at) WHERE acted_at IS NULL;
CREATE INDEX IF NOT EXISTS deal_moves_untold ON deal_moves (account_id, at) WHERE told IS NULL;

-- The team reads it. Only the trigger and the server write it.
ALTER TABLE deal_moves ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deal_moves_select ON deal_moves;
CREATE POLICY deal_moves_select ON deal_moves FOR SELECT USING (is_account_member(account_id));

-- Where Meta keeps what became of those its ads brought. Null: it isn't told.
ALTER TABLE whatsapp_config ADD COLUMN IF NOT EXISTS meta_dataset_id text;

-- Another WhatsApp account has a dataset of its own, and nobody has said yes to it.
CREATE OR REPLACE FUNCTION public.forget_meta_dataset()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.meta_dataset_id := NULL;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS whatsapp_config_dataset ON whatsapp_config;
CREATE TRIGGER whatsapp_config_dataset
  BEFORE UPDATE OF waba_id ON whatsapp_config
  FOR EACH ROW WHEN (NEW.waba_id IS DISTINCT FROM OLD.waba_id)
  EXECUTE FUNCTION forget_meta_dataset();

-- Where a deal is: closing it says more than the column it was left in.
CREATE OR REPLACE FUNCTION public.deal_phase(stage uuid, status text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN status = 'lost' THEN 'lost'
    WHEN status = 'won' AND phase IS DISTINCT FROM 'returning' THEN 'bought'
    ELSE phase
  END
  FROM pipeline_stages WHERE id = stage
$$;

CREATE OR REPLACE FUNCTION public.note_deal_move()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- On a new deal OLD is all nulls, and so is this.
  was text := deal_phase(OLD.stage_id, OLD.status);
  is_now text := deal_phase(NEW.stage_id, NEW.status);
BEGIN
  IF OLD.stage_id IS DISTINCT FROM NEW.stage_id OR was IS DISTINCT FROM is_now THEN
    INSERT INTO deal_moves (account_id, deal_id, from_stage_id, to_stage_id, from_phase, to_phase, moved_by, why, at)
    VALUES (NEW.account_id, NEW.id, OLD.stage_id, NEW.stage_id, was, is_now, auth.uid(),
            CASE WHEN NEW.status = 'lost' THEN NEW.lost_reason ELSE (
              -- The assistant writes its own lines in the notes: those that came with this change.
              SELECT string_agg(substr(line, 3), ' · ') FROM regexp_split_to_table(NEW.notes, E'\n') line
              WHERE line LIKE '🤖 %' AND line <> ALL (regexp_split_to_array(COALESCE(OLD.notes, ''), E'\n'))
            ) END,
            CASE WHEN TG_OP = 'INSERT' THEN COALESCE(NEW.created_at, now()) ELSE now() END);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS deals_note_move ON deals;
CREATE TRIGGER deals_note_move
  AFTER INSERT OR UPDATE OF stage_id, status ON deals
  FOR EACH ROW EXECUTE FUNCTION note_deal_move();

-- Everything about a person starts from who they are.
CREATE INDEX IF NOT EXISTS idx_deals_contact ON deals (contact_id);

-- They answered, whoever reads it: the assistant, a person, or nobody yet.
CREATE OR REPLACE FUNCTION public.take_off_the_list()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  who uuid;
  acc uuid;
BEGIN
  IF TG_TABLE_NAME = 'messages' THEN
    SELECT contact_id, account_id INTO who, acc FROM conversations WHERE id = NEW.conversation_id;
  ELSE
    who := NEW.contact_id;
    acc := NEW.account_id;
  END IF;
  UPDATE deals SET stage_id = talking.id
  FROM pipeline_stages listed, LATERAL (
    SELECT id FROM pipeline_stages WHERE pipeline_id = listed.pipeline_id AND phase = 'talking' ORDER BY position LIMIT 1
  ) talking
  WHERE deals.contact_id = who AND deals.account_id = acc AND deals.status = 'open' AND listed.id = deals.stage_id AND listed.phase = 'listed';
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- What they said is worth more than where they are shown.
  RAISE WARNING 'take_off_the_list: %', SQLERRM;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS messages_take_off_the_list ON messages;
CREATE TRIGGER messages_take_off_the_list
  AFTER INSERT ON messages
  FOR EACH ROW WHEN (NEW.sender_type = 'customer') EXECUTE FUNCTION take_off_the_list();

DROP TRIGGER IF EXISTS voice_calls_take_off_the_list ON voice_calls;
CREATE TRIGGER voice_calls_take_off_the_list
  AFTER INSERT OR UPDATE OF answered, contact_id ON voice_calls
  FOR EACH ROW WHEN (NEW.answered AND NEW.contact_id IS NOT NULL) EXECUTE FUNCTION take_off_the_list();

-- Where each person is now, for whoever wants to write to them: their sale,
-- the last one touched that goes on, or what is on record of them. `stage_id`
-- comes with it while the stage says the same as the sale: one that was won
-- is no longer in the column it was left in.
CREATE OR REPLACE FUNCTION public.contact_phases(p_account_id uuid DEFAULT NULL)
RETURNS TABLE (contact_id uuid, phase text, stage_id uuid)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT c.id,
    COALESCE(d.phase, CASE
      WHEN EXISTS (SELECT 1 FROM customer_care k WHERE k.contact_id = c.id) THEN 'bought'
      WHEN EXISTS (SELECT 1 FROM conversations t WHERE t.contact_id = c.id AND t.first_inbound_at IS NOT NULL)
        OR EXISTS (SELECT 1 FROM voice_calls v WHERE v.contact_id = c.id AND v.answered) THEN 'talking'
      ELSE 'listed'
    END),
    CASE WHEN d.phase IS NOT DISTINCT FROM d.meant THEN d.stage_id END
  FROM contacts c
  LEFT JOIN LATERAL (
    SELECT deal_phase(s.id, o.status) AS phase, s.phase AS meant, s.id AS stage_id
    FROM deals o JOIN pipeline_stages s ON s.id = o.stage_id
    WHERE o.contact_id = c.id AND o.account_id = c.account_id
    ORDER BY o.status IS NOT DISTINCT FROM 'lost', COALESCE(o.updated_at, o.created_at) DESC
    LIMIT 1
  ) d ON true
  WHERE c.account_id = COALESCE(p_account_id, (SELECT account_id FROM profiles WHERE user_id = auth.uid()))
$$;
REVOKE ALL ON FUNCTION public.contact_phases(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contact_phases(uuid) TO authenticated, service_role;

-- What a stage sets off can tell the team.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'ai_agent_handoff', 'ai_agent_demo', 'ai_agent_hot_lead', 'sheet_opened', 'stage_reached'));

-- ------------------------------------------------------------
-- A demo brings the moves its people made. The rest of the function is
-- unchanged from migration 085.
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
    'conversations', 'messages', 'deals', 'deal_moves', 'care_items', 'voice_calls', 'ai_knowledge_documents',
    'quick_replies', 'message_templates', 'broadcasts', 'broadcast_recipients', 'automations', 'automation_steps', 'automation_logs',
    'notifications'
  ] LOOP
    -- Creating the deals leaves a move for each one, and handing out the chats a notice: those go.
    IF tbl IN ('deal_moves', 'notifications') THEN
      EXECUTE format('DELETE FROM %I WHERE account_id = $1', tbl) USING p_account_id;
    END IF;
    CONTINUE WHEN COALESCE(jsonb_array_length(p_rows -> tbl), 0) = 0;
    SELECT string_agg(quote_ident(k), ', ') INTO cols FROM jsonb_object_keys(p_rows -> tbl -> 0) k;
    EXECUTE format(
      'INSERT INTO %1$I (%2$s) SELECT %2$s FROM jsonb_populate_recordset(NULL::%1$I, $1)', tbl, cols
    ) USING p_rows -> tbl;
  END LOOP;
END;
$$;
