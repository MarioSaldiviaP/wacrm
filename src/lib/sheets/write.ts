import { callStructured, type SetupTool, type StructuredCallArgs } from '@/lib/ai/setup/model'
import { AiError } from '@/lib/ai/types'
import { INDUSTRIES } from '@/lib/demo/industries'
import { getT } from '@/lib/i18n/translate'
import type { TranscriptTurn } from '@/lib/voice/call-event'
import { MOMENTS, readSheet, type Mover, type SheetContent, type SheetStep } from './sheet'
import { tidy } from './voice'

// ============================================================
// A sheet written from a call. The model reads what was said and gives
// it a place; what can be checked is not left to it: a quote stands only
// if the person said it, its second is the one where they did, and what
// works today comes from the list below.
// ============================================================

const t = getT('Sheet')

/** What can move a stage: who does it, and whether it works today. */
const ABLE: Record<string, readonly [by: Mover, ready: boolean, what: string]> = {
  responder: ['whatsapp', true, 'el agente de WhatsApp responde al momento y pregunta lo necesario'],
  agendar: ['whatsapp', true, 'el agente toma día y hora, y avisa al equipo para que confirme'],
  retomar: ['whatsapp', true, 'el agente vuelve a escribir a quien dejó de contestar'],
  avisar: ['whatsapp', true, 'el agente pasa la conversación a una persona, con el resumen'],
  difundir: ['whatsapp', true, 'se escribe a una lista de clientes con un mensaje aprobado'],
  pedido: ['whatsapp', false, 'el agente toma el pedido con sus productos y precios'],
  recordar: ['whatsapp', false, 'el agente recuerda una fecha antes de que llegue y reagenda'],
  consultar: ['whatsapp', false, 'el agente consulta o registra en el sistema que ya usan'],
  llamar: ['call', false, 'la asistente llama por teléfono y deja la respuesta anotada'],
  equipo: ['team', true, 'lo hace una persona de su equipo'],
}

export const SHEET_SYSTEM = `Escribes la hoja de ruta que recibe una persona después de una llamada con una asistente de voz. La abre, escucha la llamada y ve su proceso: qué dijo, en qué etapa cae y qué la haría avanzar. Recibes la conversación con los turnos numerados.

Lo que se exige:
- Solo lo que ELLA dijo. No afirmes de su negocio nada que no esté en sus turnos: ni cifras, ni problemas, ni sistemas, ni nombres. Lo que la asistente supuso y ella no confirmó, no cuenta.
- En el idioma y el trato (tú o usted) de la conversación. Frases cortas, con las palabras de su rubro, sin jerga de ventas ni de tecnología. Sin precios ni plazos.

empresa: el nombre de su empresa si se dijo; si no, cadena vacía.

industria: la de la lista cuyo negocio se parece de verdad al suyo; si ninguna, otra.

titular: lo que la llamada dejó claro, como lo diría ella. Una frase de 50 a 110 caracteres que nombre lo difícil, no el producto.

momentos: seis números de turno, donde empieza cada momento, en este orden: abrir (quién llama y por qué), entender (qué pasa hoy), encontrar lo difícil, confirmar lo entendido, ampliar (a quién más le serviría), acordar el siguiente paso. Si uno no ocurrió, repite el número del que sigue.

etapas: de 4 a 6, su proceso de principio a fin, con nombres de una o dos palabras que ella usaría.
- cita: palabras EXACTAS de un turno de ella que hablan de esa etapa, copiadas tal cual, de 3 a 9 palabras seguidas. Si no habló de esa etapa, cadena vacía. No repitas citas.
- duele: true solo en la etapa que ella dijo que más cuesta. Una como máximo.
- como: qué la haría avanzar, uno de la lista.
- mueve: esa misma acción en su caso, en una frase de 30 a 90 caracteres que empieza con un verbo («Responde…», «Llama…»). No prometas más que lo que dice la lista.

personas: 14 personas INVENTADAS, para ver el proceso con gente adentro. Nombre y apellido comunes en su país, nunca los de alguien nombrado en la llamada. que: qué le pasa hoy, de 3 a 9 palabras, propio de su rubro. hoy: la etapa donde está (la primera es 0). despues: la etapa a la que llega con el proceso andando, igual o posterior. Que hoy la mayoría esté en las primeras.

preguntas: 3 que falten para dejar armado su proceso, que se contesten con un toque, con 3 opciones cada una. No preguntes lo que ya dijo.

Entrega todo llamando a guardar_hoja una sola vez. No escribas nada más.`

const text = { type: 'string' }
const index = { type: 'integer', minimum: 0 }
const list = (properties: Record<string, unknown>) => ({
  type: 'array',
  items: { type: 'object', properties, required: Object.keys(properties) },
})
export const SHEET_TOOL: SetupTool = {
  name: 'guardar_hoja',
  description: 'Guarda la hoja de ruta de la llamada.',
  input_schema: {
    type: 'object',
    properties: {
      empresa: text,
      industria: { type: 'string', enum: [...INDUSTRIES.map((i) => i.id), 'otra'] },
      titular: text,
      momentos: { type: 'array', items: index, minItems: MOMENTS.length, maxItems: MOMENTS.length },
      etapas: list({
        nombre: text,
        cita: text,
        duele: { type: 'boolean' },
        como: { type: 'string', enum: Object.keys(ABLE), description: Object.entries(ABLE).map(([key, [, , what]]) => `${key}: ${what}`).join('. ') },
        mueve: text,
      }),
      personas: list({ nombre: text, que: text, hoy: index, despues: index }),
      preguntas: list({ texto: text, opciones: { type: 'array', items: text } }),
    },
    required: ['empresa', 'industria', 'titular', 'momentos', 'etapas', 'personas', 'preguntas'],
  },
}

const flat = (s: string) =>
  tidy(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\d]+/gu, ' ').trim()

/** The second where the person said something, or null when they didn't. */
export function saidAt(turns: TranscriptTurn[], seconds: number, quote: string): number | null {
  const wanted = flat(quote)
  if (!wanted.includes(' ')) return null
  for (const [i, turn] of turns.entries()) {
    if (turn.role !== 'user') continue
    const said = flat(turn.text)
    const from = ` ${said} `.indexOf(` ${wanted} `)
    if (from < 0) continue
    // Somewhere inside a long turn: as far in as its words are.
    return turn.at + (((turns[i + 1]?.at ?? seconds) - turn.at) * from) / said.length
  }
  return null
}

export interface CallToWrite {
  company: string
  person: string
  call: { at: string; seconds: number; agent: string; turns: TranscriptTurn[] }
  host: SheetContent['host']
}

export const callToText = ({ company, person, call }: CallToWrite) =>
  [
    `Persona: ${person || 'no la sabemos'}`,
    `Empresa: ${company || 'no la sabemos'}`,
    `Asistente: ${call.agent}`,
    '',
    'Turnos (número · segundo · quién: qué dijo):',
    ...call.turns.map((turn, i) => `${i} · ${Math.round(turn.at)} s · ${turn.role === 'user' ? 'PERSONA' : 'ASISTENTE'}: ${tidy(turn.text)}`),
  ].join('\n')

/** What comes after a call. The meeting has its day when there is one. */
export function stepsOf({ call, host }: Pick<CallToWrite, 'call' | 'host'>): SheetStep[] {
  return [
    { title: t('steps.call'), note: t('steps.with', { name: call.agent }), state: 'done', at: call.at },
    { title: t('title'), mark: t('today'), note: t('steps.here'), state: 'now' },
    { title: t('steps.meeting', { name: host.name.split(' ')[0] }), mark: t('steps.open'), state: 'next' },
    { title: t('steps.start'), mark: t('steps.open'), note: t('steps.startNote'), state: 'next' },
  ]
}

/** The same sheet with its next step on a day, or without one. */
export function withMeeting(content: SheetContent, at: string | null, minutes = 30): SheetContent {
  const next = content.steps.findIndex((s) => s.state === 'next')
  return {
    ...content,
    steps: content.steps.map((s, i) => (i === next ? { title: s.title, state: s.state, ...(at ? { at, minutes } : { mark: t('steps.open') }) } : s)),
  }
}

const rows = (v: unknown) => (Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {})) : [])

/** The model's draft as a sheet, keeping of it only what holds up against the call. */
export function sheetFrom(raw: Record<string, unknown>, input: CallToWrite): SheetContent {
  const { turns, seconds } = input.call
  const pains = rows(raw.etapas).findIndex((s) => s.duele === true)
  return readSheet({
    company: input.company || raw.empresa,
    person: input.person,
    headline: raw.titular,
    call: input.call,
    moments: (Array.isArray(raw.momentos) ? raw.momentos : []).map((n) => turns[Number(n)]?.at),
    stages: rows(raw.etapas).map((s, i) => {
      const quote = typeof s.cita === 'string' ? s.cita.trim().replace(/^[«"“'\s]+|[»"”'.,;\s]+$/g, '') : ''
      const at = quote ? saidAt(turns, seconds, quote) : null
      const [by, ready] = ABLE[String(s.como)] ?? ABLE.equipo
      return { name: s.nombre, ...(at !== null && { quote, at }), pain: i === pains && at !== null, move: s.mueve, by, ready }
    }),
    people: rows(raw.personas).map((p) => ({ name: p.nombre, what: p.que, at: p.hoy, then: p.despues })),
    steps: stepsOf(input),
    questions: rows(raw.preguntas).map((q) => ({ text: q.texto, options: q.opciones })),
    host: input.host,
    world: raw.industria,
  })
}

export async function writeSheet(model: Pick<StructuredCallArgs, 'apiKey' | 'model' | 'call'>, input: CallToWrite): Promise<SheetContent> {
  const { data } = await callStructured({ ...model, system: SHEET_SYSTEM, user: callToText(input), tool: SHEET_TOOL })
  const sheet = data && sheetFrom(data, input)
  if (!sheet?.headline || sheet.stages.length < 3) throw new AiError('The sheet came back incomplete', { code: 'sheet_incomplete' })
  return sheet
}
