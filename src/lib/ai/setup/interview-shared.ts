// The half of Sophie's interview the browser needs too: no model client.

export const INTERVIEW_LIMITS = {
  /** Answers from the owner; the last one always closes. */
  maxAnswers: 8,
  answerChars: 1200,
  messageChars: 600,
} as const

export interface InterviewMessage {
  role: 'sophie' | 'owner'
  text: string
}

export interface InterviewDraft {
  business: string
  questions: string[]
  stages: string[]
  rules: string[]
}

export interface InterviewTurn {
  message: string
  draft: InterviewDraft
  ready: boolean
}

export const transcript = (messages: InterviewMessage[]) =>
  messages.map((m) => `${m.role === 'owner' ? 'Dueño' : 'Sophie'}: ${m.text}`).join('\n')

/** The interview as the notes a setup run reads. */
export function interviewNotes(messages: InterviewMessage[], draft: InterviewDraft): string {
  const listed = (title: string, items: string[]) =>
    items.length ? `${title}:\n${items.map((i) => `- ${i}`).join('\n')}` : ''
  return [
    'Conversación de Sophie con el dueño. Los datos son los que dice el dueño; lo que pregunta Sophie no es un dato.',
    transcript(messages),
    'Lo que el dueño vio armado al terminar:',
    draft.business && `Negocio: ${draft.business}`,
    listed('Lo que el agente pregunta', draft.questions),
    listed('Etapas, en orden', draft.stages),
    listed('Lo que el agente no dice ni hace', draft.rules),
  ]
    .filter(Boolean)
    .join('\n\n')
}
