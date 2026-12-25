// Stand-in for ElevenLabs, Anthropic and WhatsApp, for local rehearsals only.
// Nothing leaves this computer: "calling" waits a few seconds and then
// delivers a signed, made-up result to the CRM's real webhook.
//   node scripts/local/run.mjs
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'

const { LOCAL_VOICE_CONFIG_ID, LOCAL_VOICE_SECRET, NEXT_PUBLIC_SITE_URL, AUTOMATION_CRON_SECRET } = process.env
const PORT = 4010
const CALL_MS = 9000
const AUDIO = new URL('./llamada.wav', import.meta.url)
const CAPTURES = new URL('../../.local/', import.meta.url)
// { what the client wrote: { client: answer } }, written by a model from the captures.
const REPLIES = new URL('./replies.json', import.meta.url)

/** The result ElevenLabs would report for a call with these variables. */
export function callResult(id, vars, phone) {
  const n = vars.nombre || 'la persona'
  const e = vars.empresa || 'tu empresa'
  const lines = [
    ['agent', `Hola, ¿hablo con ${n}? Te llamo de WSP Commerce. Dejaste tus datos en ${vars.origen || 'nuestra página'}. ¿Tienes un minuto?`, 0],
    ['user', 'Sí, dime.', 9],
    ['agent', `¿Cómo les llegan hoy los pedidos a ${e}?`, 12],
    ['user', 'Casi todo por WhatsApp. Después alguien los pasa al sistema, uno por uno.', 17],
    ['agent', 'Haz la prueba conmigo: tú eres tu cliente y yo soy tu empresa. Pídeme algo.', 24],
    ['user', 'Ya. Mándame lo mismo de la semana pasada.', 31],
    ['agent', 'Tu último pedido fue de 20 cajas del producto A y 10 del producto B. ¿Lo repito igual?', 35],
    ['user', 'Sí, pero ponle 15 del B.', 43],
    ['agent', 'Listo: 20 del A y 15 del B. ¿Te escribo por WhatsApp para verlo con tus productos?', 47],
    ['user', 'Sí, escríbeme.', 56],
  ]
  const collected = {
    acepta_whatsapp: true,
    interes: 'alto',
    dolor: '«Alguien los pasa al sistema, uno por uno.»',
    dudas: 'Cómo se conecta con su sistema actual.',
    acuerdo: 'Verlo por WhatsApp con sus propios productos.',
    proximo_paso: `Escribirle a ${n} por WhatsApp y pedirle 5 productos de ${e}.`,
  }
  return {
    type: 'post_call_transcription',
    data: {
      conversation_id: id,
      agent_name: 'Agente de voz (muestra)',
      version_id: 'muestra',
      has_audio: fs.existsSync(AUDIO),
      metadata: {
        start_time_unix_secs: Math.floor((Date.now() - CALL_MS) / 1000),
        call_duration_secs: 61,
        cost_fiat: 0.14,
        phone_call: { direction: 'outbound', external_number: phone, call_result: 'answered' },
      },
      conversation_initiation_client_data: { dynamic_variables: vars },
      transcript: lines.map(([role, message, at]) => ({ role, message, time_in_call_secs: at })),
      analysis: {
        transcript_summary: `${n}, de ${e}, recibe casi todos los pedidos por WhatsApp y los digita a mano. Probó un pedido durante la llamada, le cambió una cantidad y aceptó seguir por WhatsApp.`,
        data_collection_results: Object.fromEntries(
          Object.entries(collected).map(([key, value]) => [key, { value }]),
        ),
      },
    },
  }
}

/**
 * The same for a call about visits: whoever answers knows how the first one
 * went and not the rest. Nobody picks up a phone that ends in zero.
 */
export function visitResult(id, vars, phone) {
  if (phone.endsWith('0')) return { type: 'call_initiation_failure', data: { conversation_id: id, failure_reason: 'no-answer' } }
  const [customer] = vars.visitas.match(/(?<=^- ).+?(?=: )/m)
  const lines = [
    ['agent', vars.saludo, 0],
    ['user', 'Sí, dime. Le gustó, pero lo está comparando con otro por el precio.', 9],
    ['agent', 'Entiendo. Dejo anotado que lo está pensando por el precio. Gracias.', 16],
  ]
  return {
    type: 'post_call_transcription',
    data: {
      conversation_id: id,
      agent_name: 'Visitas (muestra)',
      has_audio: false,
      metadata: {
        start_time_unix_secs: Math.floor((Date.now() - CALL_MS) / 1000),
        call_duration_secs: 24,
        phone_call: { direction: 'outbound', external_number: phone, call_result: 'answered' },
      },
      conversation_initiation_client_data: { dynamic_variables: vars },
      transcript: lines.map(([role, message, at]) => ({ role, message, time_in_call_secs: at })),
      analysis: {
        transcript_summary: `${customer} lo está pensando: lo compara con otro por el precio.`,
        data_collection_results: { resultados: { value: `${customer} | thinking | Precio | Lo compara con otro` }, no_contactar: { value: false } },
      },
    },
  }
}

async function deliver(payload) {
  const body = JSON.stringify(payload)
  const t = Math.floor(Date.now() / 1000)
  const v0 = crypto.createHmac('sha256', LOCAL_VOICE_SECRET).update(`${t}.${body}`).digest('hex')
  const res = await fetch(`${NEXT_PUBLIC_SITE_URL}/api/voice/webhook/${LOCAL_VOICE_CONFIG_ID}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'ElevenLabs-Signature': `t=${t},v0=${v0}` },
    body,
  })
  console.log('[sample call] delivered', res.status, await res.text())
}

/** The sheet of a call as the model would hand it over, with the words that are in it. */
function sampleSheet(text) {
  const turns = [...text.matchAll(/^(\d+) · \d+ s · (PERSONA|ASISTENTE): (.*)$/gm)].map(([, n, who, said]) => ({ n: Number(n), who, said }))
  const theirs = turns.filter((t) => t.who === 'PERSONA' && t.said.split(' ').length > 4)
  const last = turns.at(-1)?.n ?? 0
  const stages = [['Pedido', 'responder', 'Responde al momento y pregunta lo necesario.'], ['Confirmación', 'avisar', 'Pasa el pedido al equipo con el resumen.'], ['Despacho', 'recordar', 'Recuerda la entrega antes del día.'], ['Factura', 'consultar', 'Consulta el estado en su sistema.'], ['Recompra', 'retomar', 'Vuelve a escribir a quien no repitió.']]
  const names = ['Constanza Rey', 'Tomás Vergara', 'Isidora Muñoz', 'Felipe Araya', 'Andrés Lillo', 'Macarena Ruiz', 'Daniela Pino', 'Rodrigo Sáez', 'Camila Orrego', 'Valentina Rojas', 'Ignacio Peralta', 'Francisca Tapia']
  return {
    empresa: '',
    industria: 'alimentos',
    titular: 'Muestra: el pedido llega bien, lo que cuesta es perseguirlo después.',
    momentos: [0, 1, 2, 3, 4, 5].map((i) => Math.min(last, Math.round((i * last) / 6))),
    etapas: stages.map(([nombre, como, mueve], i) => ({ nombre, cita: theirs[i]?.said.replace(/[.,?¿]/g, '').split(' ').slice(0, 7).join(' ') ?? '', duele: i === 1, como, mueve })),
    personas: names.map((nombre, i) => ({ nombre, que: 'Espera que alguien le responda', hoy: Math.floor(i / 4), despues: Math.min(4, Math.floor(i / 4) + 1 + (i % 3)) })),
    preguntas: [{ texto: '¿Quién confirma los pedidos?', opciones: ['Ventas', 'Bodega', 'Administración'] }, { texto: '¿Cuántos reciben al día?', opciones: ['Menos de 10', '10 a 30', 'Más de 30'] }],
  }
}

/** Reads the card out of plain words the way the model would, roughly. */
function brief(text) {
  const pick = (re) => (text.match(re)?.[1] ?? '').trim()
  const digits = (text.match(/\+?\d[\d ]{7,}\d/)?.[0] ?? '').replace(/\D/g, '')
  return {
    nombre: pick(/(?:llama|llamar|llámale|marca)\s+a\s+([A-ZÁÉÍÓÚÑ]\p{L}+)/iu),
    phone: digits ? `+${digits.length === 9 ? '56' : ''}${digits}` : '',
    empresa: pick(/\bde\s+([A-ZÁÉÍÓÚÑ][\p{L}\d&.]*(?:\s+[A-ZÁÉÍÓÚÑ][\p{L}\d&.]*)*)/u),
    origen: pick(/dej[óo] sus datos en\s+([^.,;]+)/iu),
    escenario: pick(/((?:vende|venden|tiene|tienen|son)\s[^.]+)/iu),
    objetivo: pick(/((?:quiero|para|muéstrale|muestrale)\s[^.]+)/iu),
  }
}

http
  .createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const json = (value) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(value))
    }
    const path = new URL(req.url, 'http://x').pathname
    if (path === '/v1/messages') {
      const request = JSON.parse(raw)
      if (request.tools?.[0].name === 'guardar_hoja') {
        await new Promise((done) => setTimeout(done, 2500))
        return json({
          content: [{ type: 'tool_use', id: `muestra_${crypto.randomUUID()}`, name: 'guardar_hoja', input: sampleSheet(request.messages[0].content[0].text) }],
          stop_reason: 'tool_use',
          usage: { input_tokens: 1800, output_tokens: 900 },
        })
      }
      // The chat agent carries tools; the call card does not.
      if (request.tools) {
        const system = request.system.map((b) => b.text).join('\n\n')
        const person = system.match(/^Persona: ([^,.\n]+)/m)?.[1] ?? 'sin-ficha'
        const toolsRan = request.messages.at(-1).content.some((b) => b.type === 'tool_result')
        const said = request.messages.findLast((m) => m.role === 'user' && m.content.some((b) => b.text)).content.at(-1).text
        // What the model was given, to write or judge the sample answers.
        fs.mkdirSync(CAPTURES, { recursive: true })
        fs.writeFileSync(new URL(`${person.split(' ')[0]}.json`, CAPTURES), JSON.stringify({ system, messages: request.messages }, null, 2))
        const replies = fs.existsSync(REPLIES) ? JSON.parse(fs.readFileSync(REPLIES, 'utf8')) : {}
        const reply = replies[said]?.[person]
        if (reply?.motivo && !toolsRan) {
          return json({
            content: [{ type: 'tool_use', id: `muestra_${crypto.randomUUID()}`, name: 'pasar_a_humano', input: { motivo: reply.motivo } }],
            stop_reason: 'tool_use',
            usage: { input_tokens: 900, output_tokens: 40 },
          })
        }
        return json({
          content: [{ type: 'text', text: reply?.text ?? reply ?? 'Te leo. ¿Me mandas 3 productos de los que más vendes? Con esos te muestro aquí mismo cómo entra un pedido.' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 900, output_tokens: 40 },
        })
      }
      const asked = request.messages.at(-1).content
      const text = typeof asked === 'string' ? asked : asked.map((b) => b.text ?? '').join(' ')
      return json({
        content: [{ type: 'text', text: JSON.stringify(brief(text)) }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 400, output_tokens: 90 },
      })
    }
    if (path === '/v1/convai/twilio/outbound-call') {
      const body = JSON.parse(raw)
      const id = `muestra_${crypto.randomUUID()}`
      const vars = body.conversation_initiation_client_data.dynamic_variables
      setTimeout(
        () => deliver((vars.visitas ? visitResult : callResult)(id, vars, body.to_number)).catch((e) => console.error(e.message)),
        CALL_MS,
      )
      return json({ success: true, conversation_id: id })
    }
    if (path === '/v1/convai/agents/create') return json({ agent_id: 'agente-visitas-muestra' })
    if (path.startsWith('/v1/convai/agents/'))
      return json({ conversation_config: { agent: { prompt: { llm: 'claude-haiku-5-5' } }, tts: { voice_id: 'voz-muestra' } } })
    if (path === '/v1/convai/agents')
      return json({ agents: [{ agent_id: 'agente-muestra', name: 'Agente de voz (muestra)' }] })
    if (path === '/v1/convai/phone-numbers')
      return json([{ phone_number_id: 'numero-muestra', label: 'Número de muestra' }])
    if (path === '/v1/voices') return json({ voices: [{ voice_id: 'voz-muestra', name: 'Voz de muestra' }] })
    if (path.endsWith('/audio') && fs.existsSync(AUDIO)) {
      res.setHeader('Content-Type', 'audio/wav')
      return fs.createReadStream(AUDIO).pipe(res)
    }
    // WhatsApp: every message is "accepted" and goes nowhere.
    if (/^\/v\d+\.\d\//.test(path)) {
      return json(
        path.endsWith('/messages')
          ? { messaging_product: 'whatsapp', messages: [{ id: `wamid.muestra.${crypto.randomUUID()}` }] }
          : { id: 'muestra', success: true, display_phone_number: 'Muestra', data: [] },
      )
    }
    res.statusCode = 404
    json({ error: 'not_found' })
  })
  .listen(PORT, '127.0.0.1', () => console.log(`Sample providers on http://127.0.0.1:${PORT}`))

// The clock that moves the sequences; in production the database does this.
setInterval(() => {
  fetch(`${NEXT_PUBLIC_SITE_URL}/api/automations/cron`, {
    headers: { 'x-cron-secret': AUTOMATION_CRON_SECRET },
  }).catch(() => {})
}, 30_000)
