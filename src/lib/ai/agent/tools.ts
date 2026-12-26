// ============================================================
// The sales agent's tools.
//
// Everything in this file is model-facing: tool names, descriptions and
// the text each tool answers with. It is in Spanish on purpose — the
// agent's script is, and the model reads these as part of it. The
// customer never sees any of it; the agent still replies in whatever
// language the customer writes in.
// ============================================================

import type { OrderToolName } from './order-tools'
import type { AgentSalesProfile } from './profile'
import type { VISIT_TOOL_NAME } from './visit-tools'

export const AGENT_TOOL_NAMES = [
  'guardar_lead',
  'pasar_a_humano',
  'marcar_sin_respuesta',
  'calificar',
  'solicitar_demo',
  'registrar_baja',
] as const

export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number]

export function isAgentToolName(value: unknown): value is AgentToolName {
  return (
    typeof value === 'string' &&
    (AGENT_TOOL_NAMES as readonly string[]).includes(value)
  )
}

export type AgentToolInput = Record<string, unknown>

/** null / undefined = the built-in profile (see `./profile`). */
type Profile = AgentSalesProfile | null | undefined

/** One thing the agent did on a thread (a row of `ai_agent_actions`). */
export interface AgentAction {
  tool: AgentToolName
  /** Short human-readable line; empty when the tool has nothing to say. */
  detail: string
}

export interface AgentToolDefinition {
  name: AgentToolName | OrderToolName | typeof VISIT_TOOL_NAME
  description: string
  input_schema: Record<string, unknown>
}

/** Few words and always the same ones, so the reasons can be counted. */
export const WHY_NOT = {
  type: 'string',
  description:
    'Solo si dijo por qué no compra, qué lo frena o qué no le gustó de lo que vio. En una a tres palabras, siempre las mismas: «Precio», «Ya tiene proveedor», «Plazo de entrega», «No es para ahora». Si es otra cosa, di cuál igual de corto, como «Falta de stock». Si no lo dijo, no lo incluyas.',
}

/** A day and an hour the calendar can read. */
export const MOMENT = {
  fecha: { type: 'string', description: 'Solo si dijo el día, como AAAA-MM-DD' },
  hora: { type: 'string', description: 'Solo si dijo la hora, como HH:MM de 00 a 23' },
}

/** Whether what comes next in this account is a visit. */
export const isVisitStep = (profile: Profile) =>
  !!profile && /visit|방문/i.test(`${profile.stepLabel} ${profile.nextStep}`)

export const AGENT_TOOLS: AgentToolDefinition[] = [
  {
    name: 'guardar_lead',
    description:
      'Guarda los datos del prospecto cuando ya tienes nombre y empresa (correo y ERP si los dio). Puedes volver a llamarla si agrega el correo o el ERP.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre de la persona' },
        empresa: { type: 'string', description: 'Empresa' },
        correo: { type: 'string', description: 'Correo electrónico' },
        erp: { type: 'string', description: 'ERP que usan, si lo dijo' },
        interes: { type: 'string', description: 'Qué le interesa, en una línea' },
      },
      required: ['nombre', 'empresa'],
    },
  },
  {
    name: 'pasar_a_humano',
    description:
      'Avisa al equipo para que una persona escriba en este chat. El asistente sigue respondiendo. Úsala una vez por conversación, según las reglas de «Cuándo avisas al equipo».',
    input_schema: {
      type: 'object',
      properties: {
        motivo: { type: 'string', description: 'Motivo en una línea' },
      },
      required: ['motivo'],
    },
  },
  {
    name: 'marcar_sin_respuesta',
    description:
      'Registra una pregunta del cliente que la base de conocimiento no cubre, para mejorar la base.',
    input_schema: {
      type: 'object',
      properties: {
        pregunta: { type: 'string', description: 'La pregunta, resumida' },
      },
      required: ['pregunta'],
    },
  },
  {
    name: 'calificar',
    description:
      'Anota lo que la persona ya dijo sobre su empresa. Uso interno: nunca lo menciones. Marca verdadero solo lo que dijo.',
    input_schema: {
      type: 'object',
      properties: {
        vende_a_empresas: { type: 'boolean' },
        problema_claro: {
          type: 'boolean',
          description: 'Contó un problema real con sus pedidos',
        },
        pedidos_habituales: { type: 'boolean' },
        sistema_o_listas: {
          type: 'boolean',
          description: 'Usa un ERP o tiene sus listas ordenadas',
        },
        decide: {
          type: 'boolean',
          description: 'Decide o participa en la decisión',
        },
        quiere_ahora: { type: 'boolean' },
        nombre: { type: 'string' },
        empresa: { type: 'string' },
        resumen: {
          type: 'string',
          description:
            'Rubro, problema, volumen, sistema y objeción principal, en dos líneas',
        },
        motivo_no_compra: WHY_NOT,
      },
      required: [
        'vende_a_empresas',
        'problema_claro',
        'pedidos_habituales',
        'sistema_o_listas',
        'decide',
        'quiere_ahora',
        'resumen',
      ],
    },
  },
  {
    name: 'solicitar_demo',
    description:
      'Avisa al equipo que la persona pidió o aceptó una reunión o demo en vivo. No es para quien solo quiere ver una demo: a esa persona respóndele según tu guion. No agenda: el equipo confirma la hora.',
    input_schema: {
      type: 'object',
      properties: {
        cuando: {
          type: 'string',
          description: 'Día y hora propuestos, o «por definir»',
        },
        resumen: { type: 'string' },
      },
      required: ['cuando'],
    },
  },
  {
    name: 'registrar_baja',
    description:
      'La persona pidió que no le escriban más. El asistente no vuelve a responder en este chat.',
    input_schema: { type: 'object', properties: {} },
  },
]

/**
 * The tools as the model sees them for one account.
 *
 * Without a sales profile this is `AGENT_TOOLS` itself — the same
 * object, so the request (and its prompt cache) is byte-for-byte what
 * it has always been. With one, three tools change: `calificar` carries
 * the account's own signals, `guardar_lead` stops asking a person for a
 * company and an ERP, and `solicitar_demo` names the account's own next
 * step. Names never change: the CRM side keys on them.
 *
 * `visits`: the account looks after its visits, so asking for one also
 * says what for and exactly when.
 */
export function agentToolsFor(profile: Profile, visits = false): AgentToolDefinition[] {
  if (!profile) return AGENT_TOOLS
  const companies = profile.sellsTo === 'empresas'
  return AGENT_TOOLS.map((tool): AgentToolDefinition => {
    switch (tool.name) {
      case 'guardar_lead':
        return {
          name: tool.name,
          description: companies
            ? 'Guarda los datos del prospecto cuando ya tienes nombre y empresa (correo si lo dio). Puedes volver a llamarla si agrega o corrige un dato.'
            : 'Guarda los datos de la persona cuando ya tienes su nombre (empresa y correo si los dio). Puedes volver a llamarla si agrega o corrige un dato.',
          input_schema: {
            type: 'object',
            properties: {
              nombre: { type: 'string', description: 'Nombre de la persona' },
              empresa: { type: 'string', description: 'Empresa, si corresponde' },
              correo: { type: 'string', description: 'Correo electrónico' },
              interes: { type: 'string', description: 'Qué le interesa, en una línea' },
            },
            required: companies ? ['nombre', 'empresa'] : ['nombre'],
          },
        }
      case 'calificar':
        return {
          name: tool.name,
          description:
            'Anota lo que la persona ya dijo. Uso interno: nunca lo menciones. Marca verdadero solo lo que dijo.',
          input_schema: {
            type: 'object',
            properties: {
              ...Object.fromEntries(
                profile.signals.map((s) => [s.key, { type: 'boolean', description: s.label }]),
              ),
              nombre: { type: 'string' },
              empresa: { type: 'string' },
              resumen: {
                type: 'string',
                description: 'Qué necesita, su situación y su objeción principal, en dos líneas',
              },
              motivo_no_compra: WHY_NOT,
            },
            required: [...profile.signals.map((s) => s.key), 'resumen'],
          },
        }
      case 'solicitar_demo': {
        const step =
          profile.nextStep && profile.nextStep !== profile.stepLabel
            ? `${profile.stepLabel} (${profile.nextStep})`
            : profile.stepLabel
        return {
          ...tool,
          description: `Avisa al equipo que la persona pidió o aceptó el siguiente paso: ${step}. No agenda: el equipo confirma la hora.`,
          ...(visits && isVisitStep(profile) && {
            input_schema: {
              type: 'object',
              properties: {
                cuando: { type: 'string', description: 'Día y hora propuestos, o «por definir»' },
                ...MOMENT,
                que: { type: 'string', description: 'Qué va a visitar, en pocas palabras' },
                resumen: { type: 'string' },
              },
              required: ['cuando'],
            },
          }),
        }
      }
      default:
        return tool
    }
  })
}

// ------------------------------------------------------------
// Qualification score
// ------------------------------------------------------------

/**
 * Points per qualification answer. The score is worked out here, not by
 * the model: it only reports what the person said.
 */
export const QUALIFY_POINTS = {
  vende_a_empresas: 25,
  problema_claro: 20,
  pedidos_habituales: 15,
  sistema_o_listas: 10,
  decide: 15,
  quiere_ahora: 15,
} as const

/**
 * 0–100. Only an explicit `true` counts. Scored against the account's
 * own signals when it has a sales profile, the built-in ones otherwise.
 */
export function qualifyScore(input: AgentToolInput, profile?: Profile): number {
  const weights: [string, number][] = profile
    ? profile.signals.map((s) => [s.key, s.points])
    : Object.entries(QUALIFY_POINTS)
  let score = 0
  for (const [key, points] of weights) {
    if (input[key] === true) score += points
  }
  return Math.min(100, score)
}

export type AgentStageKey = 'nuevo' | 'tibio' | 'demo'

/** From here on they are ready for the team, and it is told. */
export const HOT_SCORE = 70

/** Which pipeline stage a score lands a prospect in. */
export function stageForScore(score: number): AgentStageKey {
  if (score >= HOT_SCORE) return 'demo'
  if (score >= 40) return 'tibio'
  return 'nuevo'
}

// What people write for a day, and for an hour. Lower case, no accents.
// ponytail: the usual ways, in the app's languages. One it doesn't know
// waits as qualified, with their own words as what comes next.
const DAY =
  /\b(lunes|martes|miercoles|jueves|viernes|sabado|domingo|hoy|hoje|amanha|today|tomorrow|(mon|tues|wednes|thurs|fri|satur|sun)day|(segunda|terca|quarta|quinta|sexta)-feira)\b|(?<!\bla )\bmanana\b|\b(el|dia) \d{1,2}\b|\b\d{1,2}\/\d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2} de (ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic|jan|fev|mai|out|dez)|\b(january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2}\b|[월화수목금토일]요일|오늘|내일|모레/
// «After 3» or «between 10 and 11» still has to be settled, and «2 hours» is how long it takes.
const HOUR =
  /(?<!\b(despues de|antes de|a partir de|desde|hasta|entre|y|after|before|between|and|until|depois d[ae]s?|antes d[ae]s?|ate) (las? )?)(\b([01]?\d|2[0-3])[:h][0-5]\d\b|\b(0?[7-9]|1\d|2[0-2]) ?(hrs?|h|horas?)\b|\b\d{1,2} ?[ap]\.? ?m\b|\b(a las?|as|at) (\d{1,2}|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\b|\b(mediodia|meio-dia|noon)\b)|\d{1,2}시(?!간)/
const MEETING = /reuni|\bjunt(a|e|arse|amos)\b|visit|\bdemo|\bcitas?\b|llam|agend|\bligar|ligacao|meet|\bcall|appointment|encontr|미팅|방문|통화|회의/

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ')

/** Whether it says both a day and an hour: only then is somebody booked. */
export function saysWhen(text: string | null | undefined): boolean {
  const said = plain(text ?? '')
  return DAY.test(said) && HOUR.test(said)
}

/** The same, about seeing or calling each other: what a call agrees can be anything. */
export const isMeeting = (text: string | null | undefined): boolean => MEETING.test(plain(text ?? '')) && saysWhen(text)

// ------------------------------------------------------------
// Action log line + "already done in this chat" state
// ------------------------------------------------------------

const DETAIL_MAX = 300

/** Trimmed string field, or '' when the model sent anything else. */
export function str(input: AgentToolInput, key: string): string {
  const v = input[key]
  return typeof v === 'string' ? v.trim() : ''
}

/** The one-line summary stored with an action and shown in Activity. */
export function actionDetail(
  tool: AgentToolName,
  input: AgentToolInput,
  profile?: Profile,
): string {
  let detail = ''
  switch (tool) {
    case 'guardar_lead':
      detail = ['nombre', 'empresa', 'correo', 'erp']
        .map((k) => str(input, k))
        .filter(Boolean)
        .join(', ')
      break
    case 'solicitar_demo':
      detail = str(input, 'cuando') || 'por definir'
      break
    case 'marcar_sin_respuesta':
      detail = str(input, 'pregunta')
      break
    case 'pasar_a_humano':
      detail = str(input, 'motivo')
      break
    case 'calificar': {
      const resumen = str(input, 'resumen')
      detail = `Puntaje ${qualifyScore(input, profile)}/100${resumen ? `. ${resumen}` : ''}`
      break
    }
    case 'registrar_baja':
      detail = ''
      break
  }
  return detail.slice(0, DETAIL_MAX)
}

/**
 * What the agent already did on this thread, as one line it reads on
 * every turn. Without it the model re-saves the same lead and offers
 * the same demo again — it cannot see its own earlier tool calls once
 * they scroll out of the transcript.
 *
 * `actions` must be oldest first.
 */
export function buildAgentState(actions: AgentAction[], profile?: Profile): string {
  if (actions.length === 0) return 'Ya registrado en este chat: nada todavía.'

  const latest: Partial<Record<AgentToolName, string>> = {}
  const questions: string[] = []
  let qualified = 0
  for (const a of actions) {
    if (a.tool === 'marcar_sin_respuesta') {
      if (a.detail && !questions.includes(a.detail)) questions.push(a.detail)
    } else if (a.tool === 'calificar') {
      qualified += 1
    } else {
      latest[a.tool] = a.detail || 'sí'
    }
  }

  const parts: string[] = []
  if (latest.guardar_lead) {
    parts.push(`datos de contacto guardados (${latest.guardar_lead})`)
  }
  if (latest.solicitar_demo) {
    parts.push(
      profile
        ? `siguiente paso anotado (${profile.stepLabel}) para ${latest.solicitar_demo}, el equipo confirma la hora`
        : `reunión anotada para ${latest.solicitar_demo}, el equipo confirma la hora`,
    )
  }
  if (questions.length) {
    parts.push(`dudas ya enviadas al equipo: ${questions.slice(-8).join('; ')}`)
  }
  if (latest.pasar_a_humano) {
    parts.push(
      `equipo ya avisado para que escriba (${latest.pasar_a_humano}); no lo vuelvas a avisar`,
    )
  }
  if (latest.registrar_baja) parts.push('pidió no recibir más mensajes')
  if (qualified) {
    parts.push(
      `${profile ? 'prospecto calificado' : 'empresa calificada'} ${qualified} ${qualified === 1 ? 'vez' : 'veces'}`,
    )
  }
  return `Ya registrado en este chat: ${parts.join(' · ')}.`
}

// ------------------------------------------------------------
// What each tool tells the model after it runs
// ------------------------------------------------------------

export const TOOL_RESULT = {
  leadSaved: 'Lead guardado. Sigue la conversación según el guion.',
  teamNotified:
    'Equipo avisado. Di la frase de aviso una vez y sigue atendiendo lo que sí sabes.',
  teamAlreadyNotified:
    'El equipo ya estaba avisado. No lo anuncies otra vez; responde lo que sí sabes.',
  unanswered:
    'Registrada para el equipo. Sigue la conversación; no ofrezcas la demo si ya la ofreciste.',
  qualifiedHot: 'Anotado. Encaja: sigue con el próximo paso de tu guion.',
  qualified: 'Anotado. Sigue la conversación.',
  demoRequested:
    'Equipo avisado. La hora queda anotada, todavía no confirmada.',
  optedOut: 'Baja registrada. Despídete en una frase, sin preguntas.',
  unknown: 'Herramienta desconocida.',
  failed:
    'No se pudo registrar ahora. No se lo menciones a la persona; sigue la conversación.',
} as const

/**
 * The same answers, worded for an account whose next step is not a
 * demo. The built-in profile gets `TOOL_RESULT` itself.
 */
export function toolResultsFor(profile: Profile): Record<keyof typeof TOOL_RESULT, string> {
  if (!profile) return TOOL_RESULT
  return {
    ...TOOL_RESULT,
    unanswered:
      'Registrada para el equipo. Sigue la conversación; no ofrezcas el siguiente paso si ya lo ofreciste.',
  }
}
