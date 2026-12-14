// The template behind the agent's WhatsApp alerts to the team. Kept in
// a file of its own, free of server code, because the settings screen
// (a client component) reads it to submit the template to Meta.

export const TEAM_ALERT_TEMPLATE = 'aviso_equipo'

export interface TeamAlertBody {
  /** Meta language code the template is registered under. */
  language: string
  /** {{1}} = what happened, {{2}} = who and the detail. */
  body: string
  /** Example values Meta's reviewers see. */
  samples: [string, string]
}

/** The text each account submits, by interface language. */
export const TEAM_ALERT_BODIES: Record<string, TeamAlertBody> = {
  es: {
    language: 'es',
    body: 'Aviso de tu agente de WhatsApp: {{1}}. Detalle: {{2}}. Abre la bandeja del CRM para continuar la conversación.',
    samples: ['Demo solicitada', 'Carolina Rojas: mañana en la tarde · +56955550101'],
  },
  en: {
    language: 'en',
    body: 'Alert from your WhatsApp agent: {{1}}. Details: {{2}}. Open the CRM inbox to continue the conversation.',
    samples: ['Demo requested', 'Carolina Rojas: tomorrow afternoon · +56955550101'],
  },
  pt: {
    language: 'pt_BR',
    body: 'Aviso do seu agente de WhatsApp: {{1}}. Detalhe: {{2}}. Abra a caixa de entrada do CRM para continuar a conversa.',
    samples: ['Demo solicitada', 'Carolina Rojas: amanhã à tarde · +56955550101'],
  },
  ko: {
    language: 'ko',
    body: 'WhatsApp 에이전트 알림: {{1}}. 상세: {{2}}. CRM 받은편지함을 열어 대화를 이어가세요.',
    samples: ['데모 요청', 'Carolina Rojas: 내일 오후 · +56955550101'],
  },
}

export function teamAlertBodyFor(locale: string | null | undefined): TeamAlertBody {
  const base = String(locale ?? '').toLowerCase().split(/[-_]/)[0]
  return TEAM_ALERT_BODIES[base] ?? TEAM_ALERT_BODIES.en
}

/** What the settings screen sends to POST /api/whatsapp/templates/submit. */
export function teamAlertSubmitPayload(locale: string | null | undefined) {
  const tpl = teamAlertBodyFor(locale)
  return {
    name: TEAM_ALERT_TEMPLATE,
    category: 'Utility' as const,
    language: tpl.language,
    body_text: tpl.body,
    sample_values: { body: [...tpl.samples] },
  }
}
