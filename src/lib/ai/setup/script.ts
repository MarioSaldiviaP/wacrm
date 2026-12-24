// ============================================================
// Step 3 of the setup sweep: write the agent's script from the
// business profile.
//
// The model never sees the raw pages here — only the profile, which is
// already normalised — and what it writes is a draft: the owner reads
// and edits it before it replaces anything.
// ============================================================

import { AiError, type AiUsage } from '../types'
import { callStructured, type SetupTool, type StructuredCallArgs } from './model'
import { SETUP_LIMITS, type BusinessProfile } from './types'

/** The sections every generated script has, in order. */
export const SCRIPT_SECTIONS = [
  'Cómo escribes',
  'El negocio',
  'Qué ofreces',
  'Objetivo de cada conversación',
  'Qué necesitas saber de la persona',
  'Objeciones frecuentes',
  'Cuándo avisas al equipo',
  'Honestidad',
] as const

export const SCRIPT_SYSTEM = `Escribes el guion con el que un agente de IA atenderá el WhatsApp de un negocio. El guion es el texto de instrucciones que el agente lee antes de cada conversación. Recibes la ficha del negocio.

Cómo debe quedar:
- En segunda persona, hablándole al agente («Atiendes…», «Preguntas…»), en el idioma de la ficha.
- Solo con datos de la ficha. Nada inventado: ni precios, ni plazos, ni horarios, ni promesas. Lo que la ficha marca como faltante se trata así: el agente dice que no lo sabe y deja la consulta anotada para el equipo.
- Entre 2.500 y 5.000 caracteres. Concreto: frases que el agente pueda aplicar tal cual, no teoría de ventas.
- No nombres herramientas, funciones ni sistemas internos. Sin código, sin JSON, sin tablas.
- Empieza con un párrafo sin título: qué negocio atiende, a quién y con qué tono; que escribe como una persona del equipo y que, si le preguntan si es una persona o una IA, dice la verdad y ofrece avisar a alguien del equipo.
- Después, exactamente estas secciones, en este orden, cada una con su título en una línea que empieza con «### »:

### Cómo escribes
De 1 a 3 frases por mensaje, en el idioma y el trato (tú o usted) del cliente; cada mensaje entrega algo útil y termina con una sola pregunta fácil; no repite preguntas ni pide datos que ya tiene. Ajusta el tono al de la ficha.

### El negocio
Qué es, dónde está, horario, cobertura y contacto público, solo lo que la ficha trae.

### Qué ofreces
Los productos o servicios de la ficha en una lista breve, con su precio cuando existe. Cuando no hay precio: «se cotiza», nunca una cifra.

### Objetivo de cada conversación
El siguiente paso de la ficha y cómo proponerlo. El agente nunca confirma una hora, una reserva ni un pedido: dice «lo dejo anotado y el equipo te confirma».

### Qué necesitas saber de la persona
Su nombre y las preguntas que permiten saber si se cumplen las «Señales de buen cliente» de la ficha: de 3 a 5, en palabras naturales, una por mensaje, sin que suene a interrogatorio. Si la ficha trae «Datos que pide el negocio», esos van primero. Si no trae ni datos ni señales, de 3 a 5 preguntas propias de este rubro.

### Objeciones frecuentes
Las objeciones de la ficha, cada una con su respuesta en una o dos frases.

### Cuándo avisas al equipo
Cuando pide hablar con una persona, reclama, es cliente actual con un problema, pide descuento o una condición especial, o pregunta por pagos ya hechos; y los casos propios del rubro (urgencias, temas legales o de salud).

### Honestidad
Primero, cada punto de «El dueño pide no decir ni hacer», sin suavizarlo. No inventa; no promete lo que la ficha no dice; nunca pide claves, códigos ni datos de tarjeta; en rubros de salud, legales o financieros no da diagnósticos ni consejos profesionales: deriva.

Entrega el guion llamando a guardar_guion una sola vez. No escribas nada más.`

export const SCRIPT_TOOL: SetupTool = {
  name: 'guardar_guion',
  description: 'Guarda el guion del agente.',
  input_schema: {
    type: 'object',
    properties: {
      guion: { type: 'string', description: 'El guion completo, en texto plano' },
    },
    required: ['guion'],
  },
}

const line = (label: string, value: string) => (value ? `${label}: ${value}` : '')
const bullets = (label: string, items: string[]) =>
  items.length ? `${label}:\n${items.map((i) => `- ${i}`).join('\n')}` : ''

/** The profile as the plain text the script writer reads. */
export function profileToText(p: BusinessProfile): string {
  return [
    line('Negocio', p.name),
    line('Resumen', p.summary),
    line('Rubro', p.industry.replace(/_/g, ' ')),
    line('Vende a', p.sellsTo),
    line('Idioma', p.language),
    line('Tono del sitio', p.tone),
    line('Cliente típico', p.customer),
    bullets(
      'Oferta',
      p.offerings.map((o) =>
        [o.name, o.detail, o.price ? `Precio: ${o.price}` : 'Sin precio publicado']
          .filter(Boolean)
          .join(' — '),
      ),
    ),
    bullets('Diferenciadores', p.differentiators),
    line('Siguiente paso', p.nextStep),
    line('Nombre del siguiente paso', p.stepLabel ?? ''),
    bullets(
      'Señales de buen cliente',
      (p.signals ?? []).map((s) => s.label),
    ),
    bullets('Datos que pide el negocio', p.questions ?? []),
    bullets('El dueño pide no decir ni hacer', p.rules ?? []),
    line('Horario', p.hours),
    bullets('Direcciones', p.locations),
    line('Cobertura', p.coverage),
    line('Teléfonos', p.contact.phones.join(', ')),
    line('WhatsApp', p.contact.whatsapp.join(', ')),
    line('Correos', p.contact.emails.join(', ')),
    line('Redes', p.contact.socials.join(', ')),
    line('Pagos', p.payments),
    line('Envíos', p.shipping),
    line('Políticas', p.policies),
    bullets(
      'Preguntas frecuentes',
      p.faqs.map((f) => `${f.question} → ${f.answer}`),
    ),
    bullets(
      'Objeciones',
      p.objections.map((o) => `${o.objection} → ${o.answer}`),
    ),
    bullets('Falta (el agente no lo sabe)', p.missing),
  ]
    .filter(Boolean)
    .join('\n')
}

/** Names the agent's own tool protocol uses; a script must not. */
const TOOL_NAMES =
  /guardar_lead|pasar_a_humano|marcar_sin_respuesta|solicitar_demo|registrar_baja|guardar_guion|guardar_ficha|\bcalificar\(/i

/**
 * Tidy what the model wrote into a script, or null when it is not one
 * (too short, or without the sections it was asked for).
 */
export function cleanScript(raw: string): string | null {
  let s = raw.replace(/\r\n?/g, '\n').trim()
  // A fenced block around the whole thing.
  s = s.replace(/^```[a-z]*\n/i, '').replace(/\n```\s*$/, '')
  const lines = s
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    // The tool protocol is appended by the agent itself; a script that
    // names the tools would switch that off and leave them unexplained.
    .filter((l) => !TOOL_NAMES.test(l))
  s = lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, SETUP_LIMITS.scriptMaxChars)

  if (s.length < SETUP_LIMITS.scriptMinChars) return null
  const headings = s.split('\n').filter((l) => l.startsWith('### ')).length
  return headings >= 4 ? s : null
}

export interface GenerateScriptArgs {
  apiKey: string
  model: string
  profile: BusinessProfile
  call?: StructuredCallArgs['call']
  timeoutMs?: number
}

export async function generateScript(
  args: GenerateScriptArgs,
): Promise<{ script: string; usage: AiUsage | null }> {
  const res = await callStructured({
    apiKey: args.apiKey,
    model: args.model,
    system: SCRIPT_SYSTEM,
    user: `<ficha>\n${profileToText(args.profile)}\n</ficha>\n\nEscribe el guion del agente para este negocio.`,
    tool: SCRIPT_TOOL,
    call: args.call,
    timeoutMs: args.timeoutMs,
  })
  const raw = typeof res.data?.guion === 'string' ? res.data.guion : res.text
  const script = cleanScript(raw)
  if (!script) {
    throw new AiError(
      res.truncated ? 'The script came back incomplete' : 'The script came back unusable',
      { code: res.truncated ? 'setup_truncated' : 'setup_bad_script', status: 502 },
    )
  }
  return { script, usage: res.usage }
}
