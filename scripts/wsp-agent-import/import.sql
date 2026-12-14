-- Traspaso del historial del sistema original (wsp-agent) al CRM.
-- Una sola instrucción: si algo falla, no queda nada a medias.
-- Se puede ejecutar más de una vez sin duplicar.
DO $wsp_import$
DECLARE
  src        jsonb := $wsp_data$__DATA__$wsp_data$::jsonb;
  v_email    text  := '__OWNER_EMAIL__';
  v_account  uuid;
  v_user     uuid;
  v_currency text;
  v_pipe     uuid;
  v_n        int;
BEGIN
  SELECT a.id, a.owner_user_id, a.default_currency
    INTO v_account, v_user, v_currency
  FROM accounts a
  JOIN auth.users u ON u.id = a.owner_user_id
  WHERE lower(u.email) = lower(v_email);
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'No se encontró la cuenta de %', v_email;
  END IF;

  -- ---------- datos de origen ----------
  DROP TABLE IF EXISTS _wsp_contacts, _wsp_msgs, _wsp_deals;
  CREATE TEMP TABLE _wsp_contacts (
    phone text PRIMARY KEY, name text, company text, first_at timestamptz,
    status text, paused_until timestamptz, unread int
  ) ON COMMIT DROP;
  CREATE TEMP TABLE _wsp_msgs (
    phone text, ext text, role text, body text, at timestamptz, i int
  ) ON COMMIT DROP;
  CREATE TEMP TABLE _wsp_deals (
    phone text PRIMARY KEY, nombre text, empresa text, etapa text, prioridad int,
    origen text, canal text, primer_contacto text, ultimo_contacto text,
    ultimo_quien text, resumen text, nota text, proxima_accion text,
    created_at timestamptz, updated_at timestamptz
  ) ON COMMIT DROP;

  INSERT INTO _wsp_contacts
  SELECT DISTINCT ON (phone) phone, name, company, first_at, status, paused_until, unread
  FROM (
    SELECT regexp_replace(COALESCE(c->>'phone', ''), '\D', '', 'g') AS phone,
           NULLIF(btrim(c->>'name'), '')    AS name,
           NULLIF(btrim(c->>'company'), '') AS company,
           CASE WHEN (c->>'first_at')::numeric > 0
                THEN to_timestamp((c->>'first_at')::numeric / 1000.0) END AS first_at,
           COALESCE(NULLIF(c->>'status', ''), 'ia') AS status,
           CASE WHEN (c->>'paused_until')::numeric > 0
                THEN to_timestamp((c->>'paused_until')::numeric / 1000.0) END AS paused_until,
           COALESCE((c->>'unread')::int, 0) AS unread
    FROM jsonb_array_elements(COALESCE(src->'contacts', '[]'::jsonb)) c
  ) x
  WHERE phone <> ''
  ORDER BY phone;

  INSERT INTO _wsp_msgs
  SELECT regexp_replace(COALESCE(m->>'phone', ''), '\D', '', 'g'),
         m->>'ext', m->>'role', m->>'text',
         to_timestamp((m->>'at')::numeric / 1000.0), (m->>'i')::int
  FROM jsonb_array_elements(COALESCE(src->'messages', '[]'::jsonb)) m
  WHERE btrim(COALESCE(m->>'text', '')) <> ''
    AND COALESCE(m->>'ext', '') <> ''
    AND (m->>'at')::numeric > 0;

  INSERT INTO _wsp_deals
  SELECT DISTINCT ON (phone) *
  FROM (
    SELECT regexp_replace(COALESCE(d->>'phone', ''), '\D', '', 'g') AS phone,
           NULLIF(btrim(d->>'nombre'), '')  AS nombre,
           NULLIF(btrim(d->>'empresa'), '') AS empresa,
           lower(COALESCE(d->>'etapa', 'nuevo')) AS etapa,
           COALESCE((d->>'prioridad')::int, 2)   AS prioridad,
           NULLIF(btrim(d->>'origen'), '')          AS origen,
           NULLIF(btrim(d->>'canal'), '')           AS canal,
           NULLIF(btrim(d->>'primer_contacto'), '') AS primer_contacto,
           NULLIF(btrim(d->>'ultimo_contacto'), '') AS ultimo_contacto,
           NULLIF(btrim(d->>'ultimo_quien'), '')    AS ultimo_quien,
           NULLIF(btrim(d->>'resumen'), '')         AS resumen,
           NULLIF(btrim(d->>'nota'), '')            AS nota,
           NULLIF(btrim(d->>'proxima_accion'), '')  AS proxima_accion,
           CASE WHEN (d->>'created_at')::numeric > 0
                THEN to_timestamp((d->>'created_at')::numeric / 1000.0) END AS created_at,
           CASE WHEN (d->>'updated_at')::numeric > 0
                THEN to_timestamp((d->>'updated_at')::numeric / 1000.0) END AS updated_at
    FROM jsonb_array_elements(COALESCE(src->'deals', '[]'::jsonb)) d
  ) x
  WHERE phone <> ''
  ORDER BY phone;

  -- Todo prospecto del pipeline necesita su contacto.
  INSERT INTO _wsp_contacts (phone, name, company, first_at, status, unread)
  SELECT d.phone, d.nombre, d.empresa, d.created_at, 'personal', 0
  FROM _wsp_deals d
  WHERE NOT EXISTS (SELECT 1 FROM _wsp_contacts c WHERE c.phone = d.phone);

  -- El nombre y la empresa del pipeline mandan sobre el nombre de perfil.
  UPDATE _wsp_contacts c
  SET name = COALESCE(d.nombre, c.name), company = COALESCE(d.empresa, c.company)
  FROM _wsp_deals d
  WHERE d.phone = c.phone;

  -- ---------- contactos ----------
  INSERT INTO contacts (account_id, user_id, phone, name, company, created_at)
  SELECT v_account, v_user, t.phone, COALESCE(t.name, t.phone), t.company,
         COALESCE(t.first_at, (SELECT min(at) FROM _wsp_msgs m WHERE m.phone = t.phone), now())
  FROM _wsp_contacts t
  WHERE NOT EXISTS (
    SELECT 1 FROM contacts c
    WHERE c.account_id = v_account AND c.phone_normalized = t.phone
  );

  -- Contactos que ya existían: completa solo lo que esté vacío.
  UPDATE contacts c
  SET name = CASE
               WHEN t.name IS NOT NULL
                AND (c.name IS NULL OR btrim(c.name) = ''
                     OR regexp_replace(c.name, '\D', '', 'g') = c.phone_normalized)
               THEN t.name ELSE c.name END,
      company = COALESCE(NULLIF(btrim(c.company), ''), t.company)
  FROM _wsp_contacts t
  WHERE c.account_id = v_account AND c.phone_normalized = t.phone
    AND (c.name IS DISTINCT FROM COALESCE(t.name, c.name)
         OR (NULLIF(btrim(c.company), '') IS NULL AND t.company IS NOT NULL));

  -- ---------- conversaciones ----------
  INSERT INTO conversations (account_id, user_id, contact_id, status, unread_count, created_at, closed_at)
  SELECT v_account, v_user, c.id,
         CASE WHEN t.status = 'personal' THEN 'closed' ELSE 'open' END,
         0, agg.first_at,
         CASE WHEN t.status = 'personal' THEN agg.last_at END
  FROM _wsp_contacts t
  JOIN contacts c ON c.account_id = v_account AND c.phone_normalized = t.phone
  JOIN (SELECT phone, min(at) AS first_at, max(at) AS last_at FROM _wsp_msgs GROUP BY phone) agg
    ON agg.phone = t.phone
  ON CONFLICT (account_id, contact_id) DO NOTHING;

  -- ---------- mensajes ----------
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text,
                        message_id, status, created_at, ai_generated)
  SELECT cv.id,
         CASE m.role WHEN 'user' THEN 'customer' WHEN 'assistant' THEN 'bot' ELSE 'agent' END,
         'text', m.body, m.ext, 'delivered',
         m.at + make_interval(secs => COALESCE(m.i, 0) / 1000.0),
         m.role = 'assistant'
  FROM _wsp_msgs m
  JOIN contacts c ON c.account_id = v_account AND c.phone_normalized = m.phone
  JOIN conversations cv ON cv.account_id = v_account AND cv.contact_id = c.id
  ORDER BY m.phone, m.at, m.i
  ON CONFLICT (conversation_id, message_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  -- Cabecera de cada conversación traspasada, según sus mensajes reales.
  UPDATE conversations cv
  SET last_message_text = lm.content_text,
      last_message_at   = lm.created_at,
      first_inbound_at  = COALESCE(cv.first_inbound_at, fi.first_in),
      unread_count      = CASE WHEN t.status <> 'personal' AND lm.sender_type = 'customer'
                               THEN GREATEST(cv.unread_count, t.unread) ELSE cv.unread_count END,
      -- La pausa por respuesta del equipo viaja tal cual estaba; importar
      -- mensajes antiguos del equipo no debe crear una pausa nueva.
      ai_paused_until   = CASE WHEN t.paused_until > now() THEN t.paused_until END,
      ai_autoreply_disabled = cv.ai_autoreply_disabled OR t.status = 'baja'
  FROM _wsp_contacts t
  JOIN contacts c ON c.account_id = v_account AND c.phone_normalized = t.phone
  JOIN LATERAL (
    SELECT m.content_text, m.created_at, m.sender_type
    FROM messages m JOIN conversations x ON x.id = m.conversation_id
    WHERE x.account_id = v_account AND x.contact_id = c.id
    ORDER BY m.created_at DESC LIMIT 1
  ) lm ON true
  LEFT JOIN LATERAL (
    SELECT min(m.created_at) AS first_in
    FROM messages m JOIN conversations x ON x.id = m.conversation_id
    WHERE x.account_id = v_account AND x.contact_id = c.id AND m.sender_type = 'customer'
  ) fi ON true
  WHERE cv.account_id = v_account AND cv.contact_id = c.id
    AND EXISTS (SELECT 1 FROM _wsp_msgs m WHERE m.phone = t.phone);

  -- ---------- pipeline con las 7 etapas del sistema original ----------
  SELECT p.id INTO v_pipe FROM pipelines p
  WHERE p.account_id = v_account AND p.name = 'Ventas WhatsApp'
  ORDER BY p.created_at LIMIT 1;
  IF v_pipe IS NULL THEN
    INSERT INTO pipelines (account_id, user_id, name)
    VALUES (v_account, v_user, 'Ventas WhatsApp') RETURNING id INTO v_pipe;
  END IF;

  INSERT INTO pipeline_stages (pipeline_id, name, position, color)
  SELECT v_pipe, w.name, w.position, w.color
  FROM (VALUES ('Nuevo', 0, '#64748b'), ('Por reactivar', 1, '#8b5cf6'),
               ('Tibio', 2, '#f59e0b'), ('Demo', 3, '#16a34a'),
               ('Cliente', 4, '#0ea5e9'), ('Frío', 5, '#94a3b8'),
               ('Descartado', 6, '#ef4444')) AS w(name, position, color)
  WHERE NOT EXISTS (
    SELECT 1 FROM pipeline_stages s WHERE s.pipeline_id = v_pipe AND s.name = w.name
  );
  UPDATE pipeline_stages s SET position = w.position
  FROM (VALUES ('Nuevo', 0), ('Por reactivar', 1), ('Tibio', 2), ('Demo', 3),
               ('Cliente', 4), ('Frío', 5), ('Descartado', 6)) AS w(name, position)
  WHERE s.pipeline_id = v_pipe AND s.name = w.name AND s.position <> w.position;

  -- ---------- negocios ----------
  INSERT INTO deals (account_id, user_id, pipeline_id, stage_id, contact_id, conversation_id,
                     title, value, currency, notes, status, created_at, updated_at)
  SELECT v_account, v_user, v_pipe, st.id, c.id, cv.id,
         COALESCE(d.empresa, d.nombre, NULLIF(btrim(c.name), ''), c.phone),
         0, v_currency,
         NULLIF(concat_ws(E'\n',
           CASE WHEN d.canal = 'Agente WhatsApp' AND d.resumen IS NOT NULL
                THEN '🤖 ' || regexp_replace(d.resumen, '\s+', ' ', 'g') END,
           CASE WHEN d.canal = 'Agente WhatsApp' AND d.proxima_accion IS NOT NULL
                THEN '🤖 Próxima acción: ' || regexp_replace(d.proxima_accion, '\s+', ' ', 'g') END,
           CASE WHEN d.canal IS DISTINCT FROM 'Agente WhatsApp' THEN d.resumen END,
           CASE WHEN d.canal IS DISTINCT FROM 'Agente WhatsApp' AND d.proxima_accion IS NOT NULL
                THEN 'Próxima acción: ' || d.proxima_accion END,
           'Nota: ' || d.nota,
           'Prioridad: ' || CASE d.prioridad WHEN 1 THEN 'alta' WHEN 3 THEN 'baja' ELSE 'media' END,
           'Origen: ' || d.origen,
           'Canal: ' || d.canal,
           'Primer contacto: ' || d.primer_contacto,
           'Último contacto: ' || d.ultimo_contacto || COALESCE(' (' || d.ultimo_quien || ')', '')
         ), ''),
         'open', COALESCE(d.created_at, now()), COALESCE(d.updated_at, d.created_at, now())
  FROM _wsp_deals d
  JOIN contacts c ON c.account_id = v_account AND c.phone_normalized = d.phone
  LEFT JOIN conversations cv ON cv.account_id = v_account AND cv.contact_id = c.id
  JOIN pipeline_stages st ON st.pipeline_id = v_pipe AND st.name = CASE d.etapa
         WHEN 'reactivar' THEN 'Por reactivar' WHEN 'tibio' THEN 'Tibio'
         WHEN 'demo' THEN 'Demo' WHEN 'cliente' THEN 'Cliente'
         WHEN 'frio' THEN 'Frío' WHEN 'descartado' THEN 'Descartado'
         ELSE 'Nuevo' END
  WHERE NOT EXISTS (
    SELECT 1 FROM deals x
    WHERE x.account_id = v_account AND x.pipeline_id = v_pipe AND x.contact_id = c.id
  );

  RAISE NOTICE 'Traspaso listo: % mensajes nuevos', v_n;
END
$wsp_import$;

SELECT
  (SELECT count(*) FROM contacts c WHERE c.account_id = a.id)       AS contactos,
  (SELECT count(*) FROM conversations c WHERE c.account_id = a.id)  AS chats,
  (SELECT count(*) FROM conversations c WHERE c.account_id = a.id AND c.status = 'open') AS chats_abiertos,
  (SELECT count(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id
    WHERE c.account_id = a.id)                                      AS mensajes,
  (SELECT count(*) FROM deals d WHERE d.account_id = a.id)          AS negocios,
  (SELECT string_agg(z.name || ' ' || z.n, ' · ' ORDER BY z.position)
     FROM (SELECT s.name, s.position, count(d.id) AS n
           FROM pipelines p
           JOIN pipeline_stages s ON s.pipeline_id = p.id
           LEFT JOIN deals d ON d.stage_id = s.id
           WHERE p.account_id = a.id AND p.name = 'Ventas WhatsApp'
           GROUP BY s.name, s.position) z)                          AS por_etapa,
  (SELECT count(*) FROM conversations c WHERE c.account_id = a.id AND c.ai_paused_until > now()) AS en_pausa
FROM accounts a
JOIN auth.users u ON u.id = a.owner_user_id
WHERE lower(u.email) = lower('__OWNER_EMAIL__');
