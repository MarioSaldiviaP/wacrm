// Fills the LOCAL database with made-up companies. Refuses any other host.
//   node scripts/local/run.mjs seed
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
// Same format as src/lib/whatsapp/encryption.ts (AES-256-GCM, iv:cipher:tag).
const encrypt = (text) => {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(env.ENCRYPTION_KEY, 'hex'), iv)
  const body = c.update(text, 'utf8', 'hex') + c.final('hex')
  return `${iv.toString('hex')}:${body}:${c.getAuthTag().toString('hex')}`
}
const ago = (hours) => new Date(Date.now() - hours * 3600_000).toISOString()

const email = 'muestra@local.test'
const { data: users } = await db.auth.admin.listUsers()
let user = users.users.find((u) => u.email === email)
if (!user) {
  user = ok(
    await db.auth.admin.createUser({
      email,
      password: env.LOCAL_DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: 'Mario' },
    }),
    'user',
  ).user
}
const { account_id } = ok(
  await db.from('profiles').select('account_id').eq('user_id', user.id).single(),
  'profile',
)
const own = { account_id, user_id: user.id }
for (const table of ['deals', 'voice_calls', 'contacts', 'pipelines', 'tags', 'voice_configs', 'ai_configs', 'ai_usage_log', 'ai_knowledge_documents', 'ai_agent_actions', 'quick_replies', 'flows', 'broadcasts'])
  ok(await db.from(table).delete().eq('account_id', account_id), `clear ${table}`)
ok(await db.from('accounts').update({ name: 'WSP Commerce · local' }).eq('id', account_id), 'account')

const pipeline = ok(
  await db.from('pipelines').insert({ ...own, name: 'Ventas WhatsApp' }).select('id').single(),
  'pipeline',
)
const stages = ok(
  await db
    .from('pipeline_stages')
    .insert(
      [['Nuevo', '#3b82f6'], ['Tibio', '#f59e0b'], ['Demo', '#22c55e'], ['Cliente', '#10b981']].map(
        ([name, color], position) => ({ pipeline_id: pipeline.id, name, color, position }),
      ),
    )
    .select('id, name'),
  'stages',
)
const tag = ok(
  await db.from('tags').insert({ ...own, name: 'Aceptó WhatsApp', color: '#22c55e' }).select('id').single(),
  'tag',
)

ok(
  await db.from('voice_configs').insert({
    id: env.LOCAL_VOICE_CONFIG_ID,
    account_id,
    api_key: encrypt('muestra'),
    webhook_secret: encrypt(env.LOCAL_VOICE_SECRET),
    agent_id: 'agente-muestra',
    phone_number_id: 'numero-muestra',
    completed_tag_id: tag.id,
    outbound_enabled: true,
  }),
  'voice_configs',
)
ok(
  await db.from('ai_configs').insert({
    account_id,
    provider: 'anthropic',
    model: 'claude-sonnet-5-5',
    api_key: encrypt('muestra'),
    is_active: true,
    agent_mode: true,
    system_prompt: `Atiendes el WhatsApp de WSP Commerce, que recibe los pedidos de empresas por WhatsApp con un agente de IA y los deja listos para su sistema. Escribes como una persona del equipo: cercana, breve y directa, en español de Chile y de «tú». Si te preguntan si eres una IA, dices la verdad.
- De 1 a 3 frases por mensaje y una sola pregunta, fácil de contestar.
- Quien quiere ver cómo funciona lo ve aquí mismo, en el chat, con un pedido de sus propios productos. No ofrezcas reuniones; si la persona pide una, anótala.
- No pidas disculpas ni des explicaciones sobre demoras.
- No inventes precios, plazos, clientes ni funciones. Si no lo sabes, di que lo confirmas con el equipo.`,
    agent_timezone: 'America/Santiago',
    agent_pipeline_id: pipeline.id,
    created_by: user.id,
  }),
  'ai_configs',
)
// Left undone on purpose: the number for team alerts, so the dashboard
// also shows what a part that still needs someone looks like.
ok(
  await db.from('ai_knowledge_documents').insert([
    { account_id, created_by: user.id, title: 'Cómo entra un pedido', content: 'El cliente pide por WhatsApp, el agente confirma productos y cantidades, y el pedido queda listo para el sistema de la empresa.' },
    { account_id, created_by: user.id, title: 'Preguntas frecuentes', content: 'La conexión con el ERP está sujeta a factibilidad. Cada cliente puede repetir su último pedido y cambiar cantidades.' },
  ]),
  'knowledge',
)
ok(
  await db.from('quick_replies').insert([
    { ...own, title: 'Pedir productos', content_text: '¿Me mandas 5 productos de los que más vendes?' },
    { ...own, title: 'Pedir ERP', content_text: '¿Qué ERP o sistema usan hoy?' },
    { ...own, title: 'Mostrar en el chat', content_text: 'Te lo muestro aquí mismo. Escríbeme un pedido como lo haría un cliente tuyo.' },
  ]),
  'quick replies',
)
const flow = ok(
  await db.from('flows').insert({
    ...own, name: 'Pide ver un ejemplo', status: 'active', trigger_type: 'keyword',
    trigger_config: { keywords: ['ejemplo'], match_type: 'exact' }, entry_node_id: 'inicio',
  }).select('id').single(),
  'flow',
)
ok(
  await db.from('flow_nodes').insert([
    { flow_id: flow.id, node_key: 'inicio', node_type: 'start', config: { next_node_key: 'mensaje' } },
    { flow_id: flow.id, node_key: 'mensaje', node_type: 'send_message', config: { text: 'Escríbeme un pedido como lo haría un cliente tuyo y te muestro cómo queda.', next_node_key: 'fin' } },
    { flow_id: flow.id, node_key: 'fin', node_type: 'end', config: {} },
  ]),
  'flow nodes',
)
ok(
  await db.from('broadcasts').insert({
    ...own, name: 'Novedades de diciembre', template_name: 'muestra_dia_10', template_language: 'es',
    status: 'sent', total_recipients: 5, sent_count: 5, delivered_count: 5, read_count: 4, replied_count: 2,
  }),
  'broadcast',
)

// name, company, stage, chat [who, text, hours ago], call
const people = [
  ['Camila Rojas', 'Distribuidora Los Aromos', 'Demo',
    [['c', 'Hola, quiero ver cómo funciona', 30], ['b', 'Hola Camila. ¿Qué venden en Los Aromos?', 29.9], ['c', 'Abarrotes, a unos 200 almacenes', 28], ['b', '¿Cómo te llegan hoy los pedidos?', 27.9], ['c', 'Por WhatsApp, y los digitamos después', 5]],
    { h: 4, d: 187, interest: 'high', cost: 0.41,
      summary: 'Camila atiende unos 200 almacenes. Dos personas pasan los pedidos de WhatsApp al sistema, y los viernes se atrasan. Probó un pedido repetido durante la llamada y pidió verlo con su lista de productos.',
      pain: '«Los viernes se nos juntan 60 pedidos y salimos a las nueve.»', questions: 'Si cada cliente puede tener su propio precio.',
      agreement: 'Enviar 5 productos para armar el ejemplo.', next: 'Pedirle los 5 productos por WhatsApp hoy.' }],
  ['Rodrigo Peña', 'Ferretería Puente Alto Sur', 'Demo',
    [['c', 'Me interesa, ¿se conecta con mi sistema?', 50], ['b', 'Sí, sujeto a factibilidad. ¿Qué sistema usan?', 49.9], ['c', 'Uno hecho a medida', 26]],
    { h: 25, d: 142, interest: 'medium', cost: 0.31,
      summary: 'Rodrigo vende a maestros y constructoras. Su sistema es hecho a medida y su duda principal es la conexión.',
      pain: '«Me mandan fotos de listas escritas a mano.»', questions: 'Quién hace la conexión con un sistema a medida.',
      agreement: 'Revisar la factibilidad con quien ve su sistema.', next: 'Pedir el contacto de quien mantiene su sistema.', outcome: 'meeting' }],
  ['Valentina Soto', 'Lácteos del Valle', 'Tibio',
    [['c', '¿Cuánto cuesta?', 74], ['b', 'Te cuento los planes. ¿Cuántos pedidos reciben al día?', 73.9]],
    { h: 48, d: 96, interest: 'medium', cost: 0.22,
      summary: 'Valentina recibe unos 40 pedidos al día. Quiere hablarlo con su socio antes de avanzar.',
      pain: '«Se nos pierden pedidos cuando la persona está de vacaciones.»', questions: 'Condiciones del contrato.',
      agreement: 'Conversarlo con su socio esta semana.', next: 'Escribirle el martes para saber qué conversaron.' }],
  ['Ignacio Fuentes', 'Repuestos El Trébol', 'Nuevo',
    [['c', 'Hola, vi su página', 20], ['b', 'Hola Ignacio. ¿Cómo te piden hoy tus clientes?', 19.9]],
    { h: 18, missed: true }],
  ['Daniela Muñoz', 'Panadería Industrial Trigal', 'Tibio',
    [['c', 'Necesito ordenar los pedidos de las sucursales', 98], ['b', '¿Cuántas sucursales son?', 97.9], ['c', 'Doce', 97]],
    { h: 96, d: 154, interest: 'high', cost: 0.34,
      summary: 'Daniela coordina 12 sucursales que piden por un grupo de WhatsApp. Quiere que cada sucursal tenga su pedido habitual.',
      pain: '«En el grupo nadie sabe qué pedido ya se tomó.»', questions: 'Si funciona con pedidos internos.',
      agreement: 'Recibir la propuesta.', next: 'Enviar la propuesta.', outcome: 'proposal' }],
  ['Felipe Araya', 'Bebidas Cordillera', 'Nuevo',
    [['c', 'Quiero una demo', 2], ['b', 'Claro, Felipe. ¿Qué venden y qué ERP usan?', 1.9], ['c', 'Bebidas y aguas. Usamos Softland', 1]], null],
]

const calls = []
for (const [i, [name, company, stage, chat, call]] of people.entries()) {
  const phone = `5690000000${i + 1}`
  const contact = ok(
    await db.from('contacts').insert({ ...own, phone, name, company, created_at: ago(chat[0][2]) }).select('id').single(),
    'contact',
  )
  const last = chat.at(-1)
  const conversation = ok(
    await db
      .from('conversations')
      .insert({
        ...own,
        contact_id: contact.id,
        status: 'open',
        last_message_text: last[1],
        last_message_at: ago(last[2]),
        unread_count: last[0] === 'c' ? 1 : 0,
      })
      .select('id')
      .single(),
    'conversation',
  )
  ok(
    await db.from('messages').insert(
      chat.map(([who, text, h], k) => ({
        conversation_id: conversation.id,
        sender_type: who === 'c' ? 'customer' : 'bot',
        ai_generated: who === 'b',
        content_type: 'text',
        content_text: text,
        status: who === 'c' ? 'delivered' : 'read',
        message_id: `muestra-${i}-${k}`,
        created_at: ago(h),
      })),
    ),
    'messages',
  )
  ok(
    await db.from('deals').insert({
      ...own,
      pipeline_id: pipeline.id,
      stage_id: stages.find((s) => s.name === stage).id,
      contact_id: contact.id,
      conversation_id: conversation.id,
      title: company,
      value: 100,
      // Only the proposal is newer than the chat, so clients spread over the stations.
      updated_at: ago(call?.outcome === 'proposal' ? 0.5 : chat[0][2]),
      currency: 'USD',
      status: 'open',
    }),
    'deal',
  )
  if (!call) continue
  calls.push({
    account_id,
    contact_id: contact.id,
    conversation_id: `muestra_previa_${i}`,
    agent_name: 'Agente de voz (muestra)',
    phone: `+${phone}`,
    started_by: user.id,
    started_at: ago(call.h),
    processed_at: ago(call.h),
    scenario: `Pidió ver cómo funciona para ${company}.`,
    objective: 'Entender cómo recibe los pedidos y mostrarle uno.',
    status: call.missed ? 'failed' : 'done',
    failure_reason: call.missed ? 'no-answer' : null,
    answered: !call.missed,
    duration_secs: call.d ?? null,
    cost_usd: call.cost ?? null,
    interest: call.interest ?? null,
    summary: call.summary ?? null,
    pain: call.pain ?? null,
    questions: call.questions ?? null,
    agreement: call.agreement ?? null,
    next_step: call.next ?? null,
    outcome: call.outcome ?? null,
    accepts_whatsapp: call.missed ? null : true,
    has_audio: false,
    transcript: call.missed
      ? []
      : [
          { role: 'agent', text: `Hola, ¿hablo con ${name.split(' ')[0]}? Te llamo de WSP Commerce.`, at: 0 },
          { role: 'user', text: 'Sí, con quien habla.', at: 5 },
          { role: 'agent', text: `¿Cómo les llegan hoy los pedidos en ${company}?`, at: 8 },
          { role: 'user', text: call.pain.replace(/[«»]/g, ''), at: 14 },
          { role: 'agent', text: `Entiendo. Entonces quedamos en esto: ${call.agreement}`, at: 60 },
          { role: 'user', text: 'Ya, quedamos así.', at: 68 },
        ],
  })
}
ok(await db.from('voice_calls').insert(calls), 'voice_calls')
console.log(`Listo: ${people.length} contactos, ${calls.length} llamadas.`)
