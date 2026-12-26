-- What 092 understands of a stage's name, and what it writes when a deal
-- moves. Leaves nothing behind.
BEGIN;

DO $$
DECLARE
  wrong text;
BEGIN
  SELECT string_agg(format('%s: %s, not %s', name, COALESCE(stage_phase(name), 'nothing'), COALESCE(phase, 'nothing')), E'\n')
  INTO wrong
  FROM (VALUES
    -- The ones the app writes, in its four languages.
    ('Nuevo', 'talking'), ('Por reactivar', 'paused'), ('Tibio', 'qualified'), ('Demo', 'booked'), ('Caliente', 'booked'),
    ('Cliente', 'bought'), ('Frío', 'paused'), ('Descartado', 'lost'),
    ('New', 'talking'), ('To reactivate', 'paused'), ('Warm', 'qualified'), ('Hot', 'booked'), ('Customer', 'bought'), ('Cold', 'paused'), ('Discarded', 'lost'),
    ('Novo', 'talking'), ('Para reativar', 'paused'), ('Morno', 'qualified'), ('Quente', 'booked'), ('Frio', 'paused'),
    ('Agendado', 'booked'), ('Booked', 'booked'), ('예약됨', 'booked'),
    ('신규', 'talking'), ('재접촉', 'paused'), ('관심', 'qualified'), ('데모', 'booked'), ('유망', 'booked'), ('고객', 'bought'), ('보류', 'paused'), ('제외', 'lost'),
    ('Nuevo lead', 'talking'), ('Calificado', 'qualified'), ('Propuesta enviada', 'quoted'), ('Negociación', 'quoted'), ('Ganado', 'bought'),
    ('New Lead', 'talking'), ('Qualified', 'qualified'), ('Proposal Sent', 'quoted'), ('Negotiation', 'quoted'), ('Won', 'bought'),
    ('NEW LEADS', 'talking'), ('Calificación', 'qualified'), ('Reunión', 'booked'), ('Calientes', 'booked'), ('Reactivación', 'paused'), ('FRIOS', 'paused'),
    -- The ones businesses use.
    ('Escribió', 'talking'), ('Pidió lista', 'qualified'), ('Primer pedido', 'bought'), ('Repitió', 'returning'), ('Compra seguido', 'returning'),
    ('Consulta', 'talking'), ('Cotizado', 'quoted'), ('En revisión', 'quoted'), ('Orden de compra', 'bought'), ('Probando muestra', 'quoted'),
    ('Interesado', 'qualified'), ('Visita pedida', 'qualified'), ('Visita agendada', 'booked'), ('Visita confirmada', 'booked'), ('Visita realizada', 'booked'),
    ('Visitó', 'booked'), ('Oferta', 'quoted'), ('Reserva', 'quoted'), ('Compró', 'bought'), ('Contactado', 'talking'), ('Sin interés', 'lost'),
    ('Hora tomada', 'booked'), ('Hora reservada', 'booked'), ('Presupuesto enviado', 'quoted'), ('Tasación', 'booked'), ('Contrato enviado', 'quoted'),
    ('Matriculado', 'bought'), ('Prueba de manejo', 'booked'), ('Renovó', 'returning'), ('Por contactar', 'listed'), ('Base de clientes', 'bought'),
    ('Cliente potencial', 'talking'), ('No interesado', 'lost'), ('Por cotizar', 'qualified'), ('Cotización solicitada', 'qualified'), ('Por agendar', 'qualified'),
    ('Reunión con cliente', 'booked'), ('Pago pendiente', 'quoted'), ('En espera de pago', 'quoted'), ('En espera', 'paused'), ('Muestra interés', 'qualified'),
    ('Dejó de comprar', 'paused'), ('Por calificar', 'talking'), ('Prospecto', 'listed'), ('Closed won', 'bought'), ('Closed lost', 'lost'), ('Meeting booked', 'booked'),
    ('Hora por confirmar', 'qualified'), ('Visita por confirmar', 'qualified'), ('Hora confirmada', 'booked'), ('Visita sin confirmar', 'booked'),
    ('Orçamento enviado', 'quoted'), ('Reunião agendada', 'booked'), ('Ganho', 'bought'), ('Perdido', 'lost'),
    -- These don't say: a person does.
    ('Nueva etapa', NULL), ('Comprometido', NULL), ('En bodega', NULL), ('Etapa 3', NULL), ('Seguimiento', NULL), ('Cerrado', NULL), ('Sin compra', NULL),
    -- A word inside another one is not that word.
    ('Hotel Pacífico', NULL), ('Photos', NULL), ('Escalofríos SA', NULL)
  ) AS known(name, phase)
  WHERE stage_phase(name) IS DISTINCT FROM phase;
  IF wrong IS NOT NULL THEN
    RAISE EXCEPTION E'stages read wrong:\n%', wrong;
  END IF;
END;
$$;

INSERT INTO auth.users (id, email) VALUES ('a0000000-0000-4000-8000-0000000000f1', 'phases@ci.test'), ('a0000000-0000-4000-8000-0000000000f2', 'phases-2@ci.test');

DO $$
DECLARE
  who uuid := 'a0000000-0000-4000-8000-0000000000f1';
  acc uuid := (SELECT account_id FROM profiles WHERE user_id = who);
  others uuid := (SELECT account_id FROM profiles WHERE user_id = 'a0000000-0000-4000-8000-0000000000f2');
  board uuid;
  foreign_board uuid;
  deal uuid;
  told text;
  person uuid;
  caller uuid;
  chat uuid;
BEGIN
  INSERT INTO pipelines (user_id, account_id, name) VALUES (who, acc, 'Phases') RETURNING id INTO board;
  -- Said by the name, said by whoever wrote it, and not said.
  INSERT INTO pipeline_stages (pipeline_id, name, position, phase)
  VALUES (board, 'Interesado', 0, NULL), (board, 'Cotizado', 1, NULL), (board, 'Seguimiento', 2, 'quoted'), (board, 'Etapa 3', 3, NULL), (board, 'Cliente', 4, NULL);
  SELECT string_agg(COALESCE(phase, '-'), ' ' ORDER BY position) INTO told FROM pipeline_stages WHERE pipeline_id = board;
  IF told <> 'qualified quoted quoted - bought' THEN RAISE EXCEPTION 'phases on insert: %', told; END IF;

  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, title, created_at)
  SELECT who, acc, board, id, 'A deal', '2020-01-01' FROM pipeline_stages WHERE pipeline_id = board AND position = 0 RETURNING id INTO deal;
  PERFORM set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', who), true);
  UPDATE deals SET stage_id = (SELECT id FROM pipeline_stages WHERE pipeline_id = board AND position = 1) WHERE id = deal;
  PERFORM set_config('request.jwt.claims', '', true);
  -- Neither of these is a move.
  UPDATE deals SET title = 'Renamed' WHERE id = deal;
  UPDATE deals SET stage_id = stage_id, status = 'open' WHERE id = deal;
  UPDATE deals SET status = 'won' WHERE id = deal;
  UPDATE deals SET status = 'lost' WHERE id = deal;

  -- All of this is one transaction, so only the first one, which came in long ago, has its own time.
  SELECT string_agg(format('%s>%s%s', COALESCE(from_phase, '-'), to_phase, CASE WHEN moved_by = who THEN '!' ELSE '' END), ' ' ORDER BY at, array_position(ARRAY['quoted', 'bought', 'lost'], to_phase))
  INTO told FROM deal_moves WHERE deal_id = deal;
  IF told <> '->qualified qualified>quoted! quoted>bought bought>lost' THEN RAISE EXCEPTION 'moves: %', told; END IF;
  IF (SELECT min(at) FROM deal_moves WHERE deal_id = deal) <> '2020-01-01' THEN RAISE EXCEPTION 'a new deal is noted when it came in'; END IF;

  -- Each move says why: what the assistant wrote with it, and not what was there before.
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, title, notes)
  SELECT who, acc, board, id, 'Why', E'🤖 Score 45/100. Shop\nCall on Monday' FROM pipeline_stages WHERE pipeline_id = board AND position = 0 RETURNING id INTO deal;
  UPDATE deals SET stage_id = (SELECT id FROM pipeline_stages WHERE pipeline_id = board AND position = 1),
    notes = E'🤖 Score 45/100. Shop\n🤖 Next step: Thursday 10:00\nCall on Monday' WHERE id = deal;
  UPDATE deals SET status = 'lost', lost_reason = 'Price' WHERE id = deal;
  SELECT string_agg(why, ' | ' ORDER BY array_position(ARRAY['qualified', 'quoted', 'lost'], to_phase)) INTO told FROM deal_moves WHERE deal_id = deal;
  IF told <> 'Score 45/100. Shop | Next step: Thursday 10:00 | Price' THEN RAISE EXCEPTION 'why they moved: %', told; END IF;

  -- Whoever was only on a list and answers is talking, and nobody else moves.
  INSERT INTO pipelines (user_id, account_id, name) VALUES (who, acc, 'List') RETURNING id INTO board;
  INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES (board, 'Prospecto', 0), (board, 'Contactado', 1), (board, 'Cotizado', 2);
  INSERT INTO contacts (user_id, account_id, name, phone) VALUES (who, acc, 'Writes', '+56900000091') RETURNING id INTO person;
  INSERT INTO contacts (user_id, account_id, name, phone) VALUES (who, acc, 'Picks up', '+56900000092') RETURNING id INTO caller;
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, title)
  SELECT who, acc, board, s.id, c.id, format('%s from %s', c.name, s.name)
  FROM pipeline_stages s, contacts c WHERE s.pipeline_id = board AND s.position IN (0, 2) AND c.id IN (person, caller);
  -- Another account that got hold of who they are learns nothing, and says nothing of them.
  INSERT INTO pipelines (user_id, account_id, name) VALUES ('a0000000-0000-4000-8000-0000000000f2', others, 'List') RETURNING id INTO foreign_board;
  INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES (foreign_board, 'Prospecto', 0), (foreign_board, 'Contactado', 1), (foreign_board, 'Cliente', 2);
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, title, updated_at)
  SELECT 'a0000000-0000-4000-8000-0000000000f2', others, foreign_board, s.id, c.id, 'Foreign', now() + interval '1 day'
  FROM pipeline_stages s, contacts c WHERE s.pipeline_id = foreign_board AND s.position IN (0, 2) AND c.id IN (person, caller);
  INSERT INTO conversations (user_id, account_id, contact_id) VALUES (who, acc, person) RETURNING id INTO chat;
  INSERT INTO messages (conversation_id, sender_type, content_text) VALUES (chat, 'bot', 'Hello');
  INSERT INTO voice_calls (account_id, contact_id, conversation_id, status) VALUES (acc, caller, 'phases-ci', 'started');
  UPDATE voice_calls SET status = 'done', answered = false WHERE conversation_id = 'phases-ci';
  IF EXISTS (SELECT FROM deals d JOIN pipeline_stages s ON s.id = d.stage_id WHERE d.pipeline_id = board AND s.phase = 'talking') THEN
    RAISE EXCEPTION 'nobody has answered yet';
  END IF;
  INSERT INTO messages (conversation_id, sender_type, content_text) VALUES (chat, 'customer', 'Hi');
  UPDATE voice_calls SET answered = true WHERE conversation_id = 'phases-ci';
  SELECT string_agg(d.title || '=' || s.phase, ', ' ORDER BY d.title) INTO told FROM deals d JOIN pipeline_stages s ON s.id = d.stage_id WHERE d.pipeline_id = board;
  IF told <> 'Picks up from Cotizado=quoted, Picks up from Prospecto=talking, Writes from Cotizado=quoted, Writes from Prospecto=talking' THEN
    RAISE EXCEPTION 'off the list: %', told;
  END IF;
  SELECT string_agg(DISTINCT s.phase, ', ') INTO told FROM deals d JOIN pipeline_stages s ON s.id = d.stage_id WHERE d.pipeline_id = foreign_board;
  IF told <> 'bought, listed' THEN RAISE EXCEPTION 'another account learned they answered: %', told; END IF;
  IF EXISTS (SELECT FROM contact_phases(acc) WHERE contact_id IN (person, caller) AND phase NOT IN ('talking', 'quoted')) THEN
    RAISE EXCEPTION 'the deal of another account says where they are';
  END IF;

  -- Where each person is: the newest sale still standing or, without one, what they did.
  INSERT INTO contacts (user_id, account_id, name, phone)
  SELECT who, acc, name, '+5690000020' || row_number() OVER () FROM unnest(ARRAY['Nobody', 'Wrote', 'Won', 'Lost', 'Lost once']) name;
  INSERT INTO conversations (user_id, account_id, contact_id, first_inbound_at) SELECT who, acc, id, now() FROM contacts WHERE account_id = acc AND name = 'Wrote';
  INSERT INTO deals (user_id, account_id, pipeline_id, stage_id, contact_id, title, status)
  SELECT who, acc, board, s.id, c.id, c.name, x.status
  FROM (VALUES ('Won', 'Cotizado', 'won'), ('Lost', 'Contactado', 'lost'), ('Lost once', 'Contactado', 'lost'), ('Lost once', 'Cotizado', 'open')) x(name, stage, status)
  JOIN contacts c ON c.account_id = acc AND c.name = x.name JOIN pipeline_stages s ON s.pipeline_id = board AND s.name = x.stage;
  SELECT string_agg(c.name || '=' || p.phase || COALESCE('@' || s.name, ''), ', ' ORDER BY c.name) INTO told
  FROM contact_phases(acc) p JOIN contacts c ON c.id = p.contact_id LEFT JOIN pipeline_stages s ON s.id = p.stage_id WHERE c.phone LIKE '+569000002%';
  IF told <> 'Lost=lost, Lost once=quoted@Cotizado, Nobody=listed, Won=bought, Wrote=talking' THEN RAISE EXCEPTION 'where each one is: %', told; END IF;
  IF has_function_privilege('anon', 'contact_phases(uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'anybody can ask where people are'; END IF;

  -- Meta is told of one WhatsApp account. Another one, only when somebody says so again.
  INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, waba_id, access_token, meta_dataset_id) VALUES (who, acc, 'phases-ci', 'waba-1', 'x', 'data-1');
  UPDATE whatsapp_config SET status = 'connected', waba_id = 'waba-1' WHERE account_id = acc;
  IF (SELECT meta_dataset_id FROM whatsapp_config WHERE account_id = acc) IS DISTINCT FROM 'data-1' THEN RAISE EXCEPTION 'the dataset was forgotten'; END IF;
  UPDATE whatsapp_config SET waba_id = 'waba-2' WHERE account_id = acc;
  IF (SELECT meta_dataset_id FROM whatsapp_config WHERE account_id = acc) IS NOT NULL THEN RAISE EXCEPTION 'one account is told through the dataset of another'; END IF;

  -- The team reads its own and writes none.
  PERFORM set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', who), true);
  SET LOCAL ROLE authenticated;
  IF (SELECT count(*) FROM deal_moves WHERE deal_id = deal) <> 3 THEN RAISE EXCEPTION 'a member cannot read the moves of its account'; END IF;
  BEGIN
    INSERT INTO deal_moves (account_id, deal_id, to_phase) VALUES (acc, deal, 'bought');
    RAISE EXCEPTION 'a member wrote a move by hand';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  RAISE NOTICE 'stage phase checks passed';
END;
$$;

ROLLBACK;
