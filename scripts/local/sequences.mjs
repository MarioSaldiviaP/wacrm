// Loads three follow-up sequences into the LOCAL database and plays them
// on made-up contacts, through the CRM's real webhook, rules and clock.
// "Time passes" by moving a contact's history back. The CRM must be running.
//   node scripts/local/run.mjs seed
//   node scripts/local/run.mjs secuencias
import crypto from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

const env = process.env
const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL)
if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Local database only')
const db = createClient(url.href, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const ok = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.message}`)
  return data
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const encrypt = (text) => {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(env.ENCRYPTION_KEY, 'hex'), iv)
  const body = c.update(text, 'utf8', 'hex') + c.final('hex')
  return `${iv.toString('hex')}:${body}:${c.getAuthTag().toString('hex')}`
}

const voice = ok(
  await db.from('voice_configs').select('account_id, completed_tag_id').eq('id', env.LOCAL_VOICE_CONFIG_ID).single(),
  'voice config',
)
const { account_id } = voice
const { user_id } = ok(
  await db.from('profiles').select('user_id').eq('account_id', account_id).limit(1).single(),
  'profile',
)
const own = { account_id, user_id }
const PHONE_ID = '100000000000001'

ok(
  await db.from('whatsapp_config').upsert(
    { ...own, phone_number_id: PHONE_ID, waba_id: 'muestra', access_token: encrypt('muestra'), status: 'connected', connected_at: new Date().toISOString(), registered_at: new Date().toISOString() },
    { onConflict: 'account_id' },
  ),
  'whatsapp_config',
)

// ---- Templates: the only thing WhatsApp delivers after 24 hours ----
const buttons = [
  { type: 'QUICK_REPLY', text: 'Sí, muéstrame' },
  { type: 'QUICK_REPLY', text: 'Ahora no' },
]
const templates = {
  muestra_despues_llamada: 'Como quedamos en la llamada, seguimos por aquí. ¿Me mandas 5 productos de los que más vendes? Con esos te armo el ejemplo.',
  muestra_llamada_dia_1: 'Para el ejemplo que vimos en la llamada me sirve hasta una foto de tu lista de productos. ¿Me la mandas?',
  muestra_dia_3: 'Preguntaste cómo funciona WSP Commerce. ¿Te muestro aquí mismo cómo entra un pedido?',
  muestra_dia_10: '¿Siguen pasando a mano los pedidos que llegan por WhatsApp? Te puedo mostrar cómo se vería con tus productos.',
}
ok(
  await db.from('message_templates').upsert(
    Object.entries(templates).map(([name, body_text]) => ({
      ...own, name, body_text, language: 'es', category: 'Marketing', status: 'APPROVED',
      buttons: name.startsWith('muestra_dia') ? buttons : null,
    })),
    { onConflict: 'account_id,name,language' },
  ),
  'templates',
)

// ---- The three sequences ----
const base = { stop_on_reply: true, stop_on_human: true, hours: '09:00-20:00', timezone: 'America/Santiago' }
const wait = (amount, unit) => ['wait', { amount, unit, from: 'start' }]
const text = (t) => ['send_message', { text: t }]
const template = (template_name) => ['send_template', { template_name, language: 'es' }]
const sequences = [
  {
    name: '1 · Primeras 24 horas',
    description: 'No contestó nuestra pregunta: a las 3 horas y a las 20.',
    trigger_type: 'new_message_received',
    trigger_config: { rules: { ...base, open_question_only: true, service_window_only: true } },
    steps: [
      wait(3, 'hours'), text('¿Te muestro cómo entraría un pedido de tu empresa? Es aquí mismo, en el chat.'),
      wait(20, 'hours'), text('Mándame 3 productos que vendas y te armo el ejemplo con ellos. ¿Cuáles serían?'),
    ],
  },
  {
    name: '2 · Día 3 y día 10',
    description: 'Sigue sin contestar después de las 24 horas: usa plantillas.',
    trigger_type: 'new_message_received',
    trigger_config: { rules: { ...base, open_question_only: true } },
    steps: [wait(3, 'days'), template('muestra_dia_3'), wait(10, 'days'), template('muestra_dia_10')],
  },
  {
    name: '3 · Después de la llamada',
    description: 'Aceptó WhatsApp en la llamada: a los 2 minutos y al día siguiente.',
    trigger_type: 'tag_added',
    trigger_config: { tag_id: voice.completed_tag_id, rules: base },
    steps: [wait(2, 'minutes'), template('muestra_despues_llamada'), wait(1, 'days'), template('muestra_llamada_dia_1')],
  },
]
ok(await db.from('automations').delete().eq('account_id', account_id).in('name', sequences.map((s) => s.name)), 'clear')
for (const { steps, ...s } of sequences) {
  const { id } = ok(await db.from('automations').insert({ ...own, ...s, is_active: true }).select('id').single(), s.name)
  ok(
    await db.from('automation_steps').insert(
      steps.map(([step_type, step_config], position) => ({ automation_id: id, step_type, step_config, position })),
    ),
    'steps',
  )
}

// ---- Playing them ----
// The sample answers below are fixed, so the agent waits until the end.
const agent = (on) => db.from('ai_configs').update({ auto_reply_enabled: on }).eq('account_id', account_id)
ok(await agent(false), 'agent off')
async function post(path, body, headers = {}) {
  const res = await fetch(`${env.NEXT_PUBLIC_SITE_URL}${path}`, { method: 'POST', body, headers })
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`)
}
const person = async (phone) => {
  const contact = ok(await db.from('contacts').select('id, name').eq('account_id', account_id).eq('phone', phone).single(), phone)
  const conversation = ok(
    await db.from('conversations').select('id').eq('contact_id', contact.id).limit(1).maybeSingle(), 'conversation')
  return { ...contact, phone, conversation: conversation?.id }
}
/** The contact writes, through the same signed webhook Meta uses. */
async function says(p, body) {
  const id = `wamid.muestra.${crypto.randomUUID()}`
  const raw = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'muestra', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '56900000000', phone_number_id: PHONE_ID },
      contacts: [{ wa_id: p.phone, profile: { name: p.name } }],
      messages: [{ from: p.phone, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } }],
    } }] }],
  })
  const sig = crypto.createHmac('sha256', env.META_APP_SECRET).update(raw).digest('hex')
  await post('/api/whatsapp/webhook', raw, { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` })
  for (let i = 0; i < 20; i++) {
    await sleep(700)
    const runs = ok(
      await db.from('automation_pending_executions').select('created_at').eq('contact_id', p.id).eq('status', 'pending')
        .gte('created_at', new Date(Date.now() - 20_000).toISOString()), 'runs')
    if (runs.length >= 2) return
  }
  throw new Error(`The message from ${p.name} started no sequence`)
}
/** The agent's answer: a fixed line, no model is called. */
async function answers(p, body) {
  const created_at = new Date().toISOString()
  ok(await db.from('messages').insert({
    conversation_id: p.conversation, sender_type: 'bot', ai_generated: true, content_type: 'text',
    content_text: body, status: 'read', message_id: `muestra.${crypto.randomUUID()}`, created_at,
  }), 'answer')
  ok(await db.from('conversations').update({ last_message_text: body, last_message_at: created_at }).eq('id', p.conversation), 'preview')
}
/** Moves everything about one contact into the past, then runs the clock. */
async function passes(p, hours) {
  const shift = async (table, filter, columns) => {
    for (const row of ok(await db.from(table).select(['id', ...columns].join()).match(filter), table)) {
      const moved = Object.fromEntries(
        columns.filter((c) => row[c]).map((c) => [c, new Date(Date.parse(row[c]) - hours * 3600_000).toISOString()]))
      ok(await db.from(table).update(moved).eq('id', row.id), table)
    }
  }
  if (p.conversation) {
    await shift('messages', { conversation_id: p.conversation }, ['created_at'])
    await shift('conversations', { id: p.conversation }, ['last_message_at', 'last_inbound_at', 'first_inbound_at', 'last_reply_at'])
  }
  await shift('automation_logs', { contact_id: p.id }, ['created_at'])
  await shift('automation_pending_executions', { contact_id: p.id }, ['run_at', 'created_at'])
  await shift('voice_calls', { contact_id: p.id }, ['started_at', 'processed_at'])
  const res = await fetch(`${env.NEXT_PUBLIC_SITE_URL}/api/automations/cron`, {
    headers: { 'x-cron-secret': env.AUTOMATION_CRON_SECRET },
  })
  if (!res.ok) throw new Error(`clock: ${res.status}`)
}

// Never answers: gets all four messages.
const ignacio = await person('56900000004')
await says(ignacio, 'Ya, cuéntame cómo funciona')
await answers(ignacio, 'Tu cliente pide por WhatsApp y el pedido queda en tu sistema. ¿Cómo te piden hoy?')
for (const hours of [3.01, 17, 52, 168]) await passes(ignacio, hours)

// Answers after the first message: the rest stops.
const valentina = await person('56900000003')
await says(valentina, 'Unos 40 pedidos al día')
await answers(valentina, '¿Y quién los pasa hoy al sistema?')
await passes(valentina, 3.01)
await says(valentina, 'Dos personas. Sí, muéstrame')
await answers(valentina, 'Listo, Valentina. Te lo muestro ahora con tus quesos y yogures.')
await passes(valentina, 17)

// Waiting for us: a reminder would be out of place, so none goes out.
const felipe = await person('56900000006')
await says(felipe, 'Son unos 120 clientes')
await passes(felipe, 3.01)

// A call that ended in "yes, write to me".
const PHONE = '56900000009'
ok(await db.from('contacts').delete().eq('account_id', account_id).eq('phone', PHONE), 'andrea')
ok(await db.from('voice_calls').delete().eq('account_id', account_id).eq('phone', `+${PHONE}`), 'andrea calls')
await fetch('http://127.0.0.1:4010/v1/convai/twilio/outbound-call', {
  method: 'POST',
  body: JSON.stringify({
    to_number: `+${PHONE}`,
    conversation_initiation_client_data: {
      dynamic_variables: { nombre: 'Andrea', empresa: 'Comercial Los Robles', origen: 'la campaña de Instagram' },
    },
  }),
})
await sleep(13_000)
await passes(await person(PHONE), 0.04)

ok(await agent(true), 'agent on')

const log = ok(
  await db.from('automation_logs').select('status, error_message, steps_executed, contacts(name), automations(name)')
    .eq('account_id', account_id).order('created_at'), 'log')
for (const l of log)
  console.log(`${l.contacts?.name} | ${l.automations?.name} | ${l.status} | ${l.error_message ?? ''} | ${l.steps_executed.map((s) => s.detail ?? s.message ?? s.status).join(' → ')}`)
