// The visit tool: only offered where visits are looked after, and only
// while the person has one in hand. What it does is in `@/lib/visits/desk`.
// Model-facing, so in Spanish like `./tools`.

import { MOMENT, WHY_NOT, type AgentToolDefinition } from './tools'

export const VISIT_TOOL_NAME = 'anotar_visita'

export const VISIT_TOOL: AgentToolDefinition = {
  name: VISIT_TOOL_NAME,
  description:
    'Anota lo que la persona dice de la visita que está en su ficha: si va, si la cambia o la cancela y, después de ir, cómo le fue. Marca solo lo que dijo. No confirma horas: eso lo hace el equipo.',
  input_schema: {
    type: 'object',
    properties: {
      que_paso: {
        type: 'string',
        enum: ['va', 'cambia', 'cancela', 'le_intereso', 'lo_piensa', 'no_le_intereso', 'no_fue'],
        description:
          'va: confirma que irá · cambia: pide otro día u otra hora · cancela: ya no quiere ir · le_intereso: fue y quiere seguir · lo_piensa: fue y no se decide · no_le_intereso: fue y no quiere · no_fue: no llegó',
      },
      ...MOMENT,
      motivo: WHY_NOT,
      detalle: { type: 'string', description: 'Lo que dijo, en una frase corta' },
    },
    required: ['que_paso'],
  },
}

export const VISIT_RESULT = {
  none: 'No tiene una visita anotada. Sigue la conversación.',
  going: 'Anotado que va. Agradécele en una frase.',
  unconfirmed: 'El equipo todavía no confirma esa hora: díselo así y no la des por confirmada.',
  moved: 'Cambio anotado y equipo avisado. La nueva hora queda por confirmar.',
  cancelled: 'Visita cancelada y equipo avisado. No insistas.',
  early: 'La visita todavía no ocurre, así que no se anotó un resultado. Sigue la conversación.',
  noted: 'Anotado y equipo avisado. Agradécele que te lo haya contado y sigue según tu guion.',
} as const
