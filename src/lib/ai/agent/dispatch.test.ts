import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AiError, type AiConfig } from '../types'
import { AGENT_BAD_REQUEST, type AgentMessage } from './anthropic'
import type { AgentTurnResult } from './run'
import { AGENT_TOOLS } from './tools'
import type { AgentSalesProfile } from './profile'

const h = vi.hoisted(() => ({
  buildAgentMessages: vi.fn(),
  runAgentTurn: vi.fn(),
  createAgentExecutor: vi.fn(),
  fileNewcomer: vi.fn(async () => {}),
  flagUnanswered: vi.fn(),
  clearUnansweredFlag: vi.fn(),
  retrieveKnowledge: vi.fn(),
  logAiUsage: vi.fn(),
  engineSendText: vi.fn(),
  applyPendingMessageStatuses: vi.fn(),
  alertFailedAgentReply: vi.fn(),
  checkRateLimit: vi.fn(),
}))

vi.mock('./context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./context')>()),
  buildAgentMessages: h.buildAgentMessages,
}))
vi.mock('./run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./run')>()),
  runAgentTurn: h.runAgentTurn,
}))
vi.mock('./execute', () => ({
  createAgentExecutor: h.createAgentExecutor,
  fileNewcomer: h.fileNewcomer,
  flagUnanswered: h.flagUnanswered,
  clearUnansweredFlag: h.clearUnansweredFlag,
}))
vi.mock('./media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./media')>()),
  createAgentImageLoader: () => async () => null,
}))
vi.mock('../knowledge', () => ({ retrieveKnowledge: h.retrieveKnowledge }))
vi.mock('../usage', () => ({ logAiUsage: h.logAiUsage }))
vi.mock('@/lib/flows/meta-send', () => ({ engineSendText: h.engineSendText }))
vi.mock('./delivery-failure', () => ({ alertFailedAgentReply: h.alertFailedAgentReply }))
vi.mock('@/lib/whatsapp/message-status-sync', () => ({
  applyPendingMessageStatuses: h.applyPendingMessageStatuses,
}))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: h.checkRateLimit,
  RATE_LIMITS: { aiAutoReplyAccount: { limit: 30, windowMs: 60_000 } },
}))

import {
  dispatchInboundToSalesAgent,
  isAutomatedSender,
  isHumanPauseActive,
  isServiceWindowOpen,
} from './dispatch'

// ------------------------------------------------------------
// Thread state the fake database answers from. Tests change it — and
// `runAgentTurn` can change it mid-turn — to stage what happened.
// ------------------------------------------------------------

interface Thread {
  latest: {
    sender_type: string
    message_id: string | null
    content_type: string
    content_text: string | null
    created_at: string
  } | null
  /** A reply of the agent stored after the customer's message. */
  crossed: boolean
  gate: {
    assigned_agent_id: string | null
    ai_autoreply_disabled: boolean
    ai_paused_until: string | null
  } | null
  contactName: string | null
  contactPhone: string | null
  /** The contact carries the account's demo tag. */
  demo: boolean
  tagsFail: boolean
  repliesToday: number
  actions: { tool: string; detail: string | null }[]
}

let thread: Thread

function fakeDb(): SupabaseClient {
  return {
    from(table: string) {
      let head = false
      let hers = true
      const rows = (): unknown[] => {
        if (table === 'messages') {
          const reply = { ...thread.latest, sender_type: 'bot', message_id: 'wamid.reply' }
          return [...(thread.crossed && hers ? [reply] : []), ...(thread.latest ? [thread.latest] : [])]
        }
        if (table === 'ai_agent_actions') return thread.actions
        if (table === 'tags') return [{ id: 'tag-demo', name: 'Demo de prueba' }]
        if (table === 'contact_tags') return thread.demo ? [{ tag_id: 'tag-demo' }] : []
        return []
      }
      const single = () => {
        if (table === 'conversations') return thread.gate
        if (table === 'contacts') {
          return { name: thread.contactName, phone: thread.contactPhone }
        }
        return null
      }
      const chain: Record<string, unknown> = {
        select: (_cols: string, opts?: { head?: boolean }) => {
          head = opts?.head === true
          return chain
        },
        eq: (col: string) => {
          if (col === 'ai_generated') hers = false
          return chain
        },
        gte: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: () => Promise.resolve({ data: single(), error: null }),
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve(
            head
              ? { data: null, error: null, count: thread.repliesToday }
              : table === 'tags' && thread.tagsFail
                ? { data: null, error: { message: 'tags unavailable' } }
                : { data: rows(), error: null },
          ).then(resolve),
      }
      return chain
    },
  } as unknown as SupabaseClient
}

const CONFIG: AiConfig = {
  provider: 'anthropic',
  model: 'claude-test',
  baseUrl: null,
  apiKey: 'sk-ant-test',
  systemPrompt: 'Guion',
  isActive: true,
  autoReplyEnabled: true,
  autoReplyMaxPerConversation: 3,
  handoffAgentId: null,
  embeddingsApiKey: null,
  agentMode: true,
  agentDebounceSeconds: 4,
  agentHumanPauseHours: 12,
  agentPipelineId: null,
  agentTimezone: 'America/Santiago',
}

const TRANSCRIPT: AgentMessage[] = [
  { role: 'user', content: [{ type: 'text', text: 'hola' }] },
]

const turn = (over: Partial<AgentTurnResult> = {}): AgentTurnResult => ({
  reply: '¡Hola! ¿Le vendes a empresas?',
  silent: false,
  problem: null,
  tools: [],
  usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
  ...over,
})

const sleep = vi.fn(async () => {})
const showTyping = vi.fn(async () => {})

function dispatch(config: AiConfig = CONFIG) {
  return dispatchInboundToSalesAgent({
    db: fakeDb(),
    config,
    accountId: 'acct-1',
    conversationId: 'conv-1',
    contactId: 'contact-1',
    configOwnerUserId: 'owner-1',
    inboundMessageId: 'wamid.1',
    showTyping,
    sleep,
  })
}

beforeEach(() => {
  thread = {
    latest: {
      sender_type: 'customer',
      message_id: 'wamid.1',
      content_type: 'text',
      content_text: 'hola',
      created_at: new Date().toISOString(),
    },
    crossed: false,
    gate: {
      assigned_agent_id: null,
      ai_autoreply_disabled: false,
      ai_paused_until: null,
    },
    contactName: 'Ana',
    contactPhone: '56911112222',
    demo: false,
    tagsFail: false,
    repliesToday: 0,
    actions: [],
  }
  vi.clearAllMocks()
  h.buildAgentMessages.mockResolvedValue(TRANSCRIPT)
  h.runAgentTurn.mockResolvedValue(turn())
  h.createAgentExecutor.mockReturnValue(async () => 'ok')
  h.flagUnanswered.mockResolvedValue(undefined)
  h.clearUnansweredFlag.mockResolvedValue(undefined)
  h.retrieveKnowledge.mockResolvedValue([])
  h.engineSendText.mockResolvedValue({ whatsapp_message_id: 'out-1' })
  h.applyPendingMessageStatuses.mockResolvedValue([])
  h.checkRateLimit.mockReturnValue({ success: true })
})

describe('isAutomatedSender', () => {
  it('spots platform accounts by name', () => {
    expect(isAutomatedSender('Facebook', 'hola')).toBe(true)
    expect(isAutomatedSender(' WhatsApp ', 'hola')).toBe(true)
    expect(isAutomatedSender('Ana', 'hola')).toBe(false)
  })

  it('spots one-time codes in Spanish and English', () => {
    expect(isAutomatedSender('X', 'Tu código de verificación es 482913')).toBe(true)
    expect(isAutomatedSender('X', '482913 is your verification code')).toBe(true)
    expect(isAutomatedSender('X', 'No compartas este código: 1234')).toBe(true)
  })

  it('does not mistake a customer mentioning a number for a code', () => {
    expect(isAutomatedSender('Ana', 'Hacemos unos 1500 pedidos al mes')).toBe(false)
    expect(isAutomatedSender(null, null)).toBe(false)
  })
})

describe('isHumanPauseActive', () => {
  const now = Date.parse('2026-12-14T12:00:00Z')
  it('is active only while the time is still ahead', () => {
    expect(isHumanPauseActive('2026-12-14T13:00:00Z', now)).toBe(true)
    expect(isHumanPauseActive('2026-12-14T11:00:00Z', now)).toBe(false)
    expect(isHumanPauseActive(null, now)).toBe(false)
    expect(isHumanPauseActive('not a date', now)).toBe(false)
  })
})

describe('isServiceWindowOpen', () => {
  const now = Date.parse('2026-12-17T18:00:00Z')
  it('is open for 24 hours after the customer wrote, by their timestamp', () => {
    expect(isServiceWindowOpen('2026-12-16T18:00:01Z', now)).toBe(true)
    expect(isServiceWindowOpen('2026-12-16T18:00:00Z', now)).toBe(false)
    expect(isServiceWindowOpen(null, now)).toBe(false)
  })
})

describe('dispatchInboundToSalesAgent', () => {
  // The 16-Dec case: a button tap processed ~30 h late after an outage.
  it('does not send free text once the 24 hours are over, and flags the chat', async () => {
    thread.latest!.created_at = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString()
    await dispatch()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.runAgentTurn).not.toHaveBeenCalled()
    expect(h.flagUnanswered).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1' }),
      'window_closed',
    )
  })

  it('waits, answers and sends on the happy path', async () => {
    await dispatch()

    expect(sleep).toHaveBeenCalledWith(4000)
    expect(showTyping).toHaveBeenCalledTimes(1)
    expect(h.engineSendText).toHaveBeenCalledWith({
      accountId: 'acct-1',
      userId: 'owner-1',
      conversationId: 'conv-1',
      contactId: 'contact-1',
      text: '¡Hola! ¿Le vendes a empresas?',
      aiGenerated: true,
    })
    expect(h.logAiUsage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ mode: 'auto_reply', provider: 'anthropic' }),
    )
    expect(h.clearUnansweredFlag).toHaveBeenCalledTimes(1)
  })

  it('does not wait when the debounce is zero', async () => {
    await dispatch({ ...CONFIG, agentDebounceSeconds: 0 })
    expect(sleep).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('feeds the model what it already did on this thread', async () => {
    thread.actions = [
      { tool: 'solicitar_demo', detail: 'jueves en la tarde' },
      { tool: 'not_a_tool', detail: 'ignored' },
    ]
    await dispatch()
    const { system } = h.runAgentTurn.mock.calls[0][0]
    expect(system[1].text).toContain('reunión anotada para jueves en la tarde')
    expect(system[1].text).not.toContain('ignored')
  })

  it('hands the tools the account context, not just the conversation', async () => {
    await dispatch({ ...CONFIG, handoffAgentId: 'maria-1', agentPipelineId: 'pipe-7' })
    expect(h.createAgentExecutor).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acct-1',
        conversationId: 'conv-1',
        contactId: 'contact-1',
        ownerUserId: 'owner-1',
        handoffAgentId: 'maria-1',
        pipelineId: 'pipe-7',
      }),
    )
  })

  it('passes the alert phone to the tools, and null when there is none', async () => {
    await dispatch({ ...CONFIG, agentAlertPhone: '56987654321' })
    expect(h.createAgentExecutor.mock.calls[0][0]).toMatchObject({ alertPhone: '56987654321' })

    h.createAgentExecutor.mockClear()
    await dispatch()
    expect(h.createAgentExecutor.mock.calls[0][0]).toMatchObject({ alertPhone: null })
  })

  it('answers a demo chat like any other, and tells the tools it is one', async () => {
    thread.demo = true
    await dispatch()
    expect(h.runAgentTurn).toHaveBeenCalledTimes(1)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    expect(h.createAgentExecutor.mock.calls[0][0]).toMatchObject({ demoChat: true })

    h.createAgentExecutor.mockClear()
    thread.demo = false
    await dispatch()
    expect(h.createAgentExecutor.mock.calls[0][0]).toMatchObject({ demoChat: false })
  })

  it('treats the chat as a normal one when the tags cannot be read', async () => {
    thread.demo = true
    thread.tagsFail = true
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await dispatch()
    error.mockRestore()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    expect(h.createAgentExecutor.mock.calls[0][0]).toMatchObject({ demoChat: false })
  })

  it('keeps answering customers when an alert phone is set', async () => {
    await dispatch({ ...CONFIG, agentAlertPhone: '56987654321' })
    expect(h.runAgentTurn).toHaveBeenCalledTimes(1)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('runs an account without a profile on the built-in tools and rules', async () => {
    thread.actions = [{ tool: 'calificar', detail: 'Puntaje 40/100' }]
    await dispatch()
    const args = h.runAgentTurn.mock.calls[0][0]
    expect(args.tools).toBe(AGENT_TOOLS)
    expect(args.system[0].text).toContain('apenas pida o acepte una demo o reunión')
    expect(args.system[1].text).toContain('empresa calificada 1 vez')
    expect(h.createAgentExecutor.mock.calls[0][0].profile).toBeNull()
  })

  it('runs an account with a profile on its own signals, rules and wording', async () => {
    const profile: AgentSalesProfile = {
      stepLabel: 'hora de evaluación',
      nextStep: 'Agendar una evaluación inicial',
      sellsTo: 'personas',
      signals: [
        { key: 'senal_1', label: 'Tiene dolor ahora', points: 40 },
        { key: 'senal_2', label: 'Vive en Temuco', points: 30 },
        { key: 'senal_3', label: 'Puede venir esta semana', points: 30 },
      ],
    }
    thread.actions = [
      { tool: 'solicitar_demo', detail: 'jueves 10:00' },
      { tool: 'calificar', detail: 'Puntaje 70/100' },
    ]
    await dispatch({ ...CONFIG, agentProfile: profile })

    const args = h.runAgentTurn.mock.calls[0][0]
    const calificar = args.tools.find((t: { name: string }) => t.name === 'calificar')
    expect(Object.keys(calificar.input_schema.properties)).toEqual([
      'senal_1',
      'senal_2',
      'senal_3',
      'nombre',
      'empresa',
      'resumen',
      'motivo_no_compra',
    ])
    expect(args.system[0].text).toContain('acepte el siguiente paso (hora de evaluación)')
    expect(args.system[0].text).not.toContain('una demo o reunión')
    expect(args.system[1].text).toContain(
      'siguiente paso anotado (hora de evaluación) para jueves 10:00',
    )
    expect(args.system[1].text).toContain('prospecto calificado 1 vez')
    expect(h.createAgentExecutor.mock.calls[0][0].profile).toBe(profile)
  })

  it('answers a message that crossed with its own reply', async () => {
    thread.crossed = true
    await dispatch()
    expect(h.buildAgentMessages.mock.calls[0][2]).toMatchObject({ answering: 'wamid.1' })
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  describe('stands down before spending a model call when', () => {
    const expectQuiet = () => {
      expect(h.runAgentTurn).not.toHaveBeenCalled()
      expect(h.engineSendText).not.toHaveBeenCalled()
    }

    it('a newer customer message arrived during the wait', async () => {
      thread.latest!.message_id = 'wamid.2'
      await dispatch()
      expectQuiet()
    })

    it('a teammate answered during the wait', async () => {
      thread.latest!.sender_type = 'agent'
      await dispatch()
      expectQuiet()
    })

    it('the newest message has nothing to react to (a reaction)', async () => {
      thread.latest!.content_text = null
      await dispatch()
      expectQuiet()
    })

    it('a human owns the thread', async () => {
      thread.gate!.assigned_agent_id = 'maria-1'
      await dispatch()
      expectQuiet()
    })

    it('the bot is turned off on the thread', async () => {
      thread.gate!.ai_autoreply_disabled = true
      await dispatch()
      expectQuiet()
    })

    it('a teammate wrote recently', async () => {
      thread.gate!.ai_paused_until = new Date(Date.now() + 3_600_000).toISOString()
      await dispatch()
      expectQuiet()
    })

    it('the sender is a machine', async () => {
      thread.contactName = 'Facebook'
      await dispatch()
      expectQuiet()
    })

    // The colleague who gets the agent's alerts on WhatsApp may answer
    // one of them. That reply reaches the same line as a customer's.
    it('the sender is the team number the alerts go to', async () => {
      thread.contactPhone = '+56 9 8765 4321'
      await dispatch({ ...CONFIG, agentAlertPhone: '56987654321' })
      expectQuiet()
    })

    it('the thread hit the daily reply cap', async () => {
      thread.repliesToday = 60
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      await dispatch()
      expect(h.flagUnanswered).toHaveBeenCalledTimes(1)
      expectQuiet()
      warn.mockRestore()
    })

    it('the account is over its rate limit', async () => {
      h.checkRateLimit.mockReturnValue({ success: false })
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      await dispatch()
      expect(h.flagUnanswered).toHaveBeenCalledTimes(1)
      expectQuiet()
      warn.mockRestore()
    })

    it('the transcript does not end on the customer', async () => {
      h.buildAgentMessages.mockResolvedValue([
        ...TRANSCRIPT,
        { role: 'assistant', content: [{ type: 'text', text: 'hola' }] },
      ])
      await dispatch()
      expectQuiet()
    })
  })

  describe('photos from the customer', () => {
    const PHOTO = {
      type: 'image' as const,
      source: { type: 'base64' as const, media_type: 'image/jpeg', data: 'AAAA' },
    }
    const WITH_PHOTO: AgentMessage[] = [
      {
        role: 'user',
        content: [PHOTO, { type: 'text', text: '[El cliente envió una imagen]' }],
      },
    ]
    const rejected = () =>
      new AiError('Anthropic 400: image', { code: AGENT_BAD_REQUEST })

    it('asks the transcript builder to attach them', async () => {
      await dispatch()
      const [, conversationId, options] = h.buildAgentMessages.mock.calls[0]
      expect(conversationId).toBe('conv-1')
      expect(typeof options.loadImage).toBe('function')
    })

    it('answers from the descriptions when the API turns a photo down', async () => {
      h.buildAgentMessages.mockResolvedValue(WITH_PHOTO)
      h.runAgentTurn.mockRejectedValueOnce(rejected())
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      await dispatch()
      warn.mockRestore()

      expect(h.runAgentTurn).toHaveBeenCalledTimes(2)
      expect(h.runAgentTurn.mock.calls[0][0].messages).toEqual(WITH_PHOTO)
      expect(h.runAgentTurn.mock.calls[1][0].messages).toEqual([
        {
          role: 'user',
          content: [{ type: 'text', text: '[El cliente envió una imagen]' }],
        },
      ])
      // Same system on the retry — it is a fresh turn, but the prompt
      // cache is keyed on it.
      expect(h.runAgentTurn.mock.calls[1][0].system).toBe(
        h.runAgentTurn.mock.calls[0][0].system,
      )
      expect(h.engineSendText).toHaveBeenCalledTimes(1)
      expect(h.flagUnanswered).not.toHaveBeenCalled()
    })

    it('does not repeat a turn whose tools already ran', async () => {
      h.buildAgentMessages.mockResolvedValue(WITH_PHOTO)
      h.runAgentTurn.mockImplementationOnce(
        async (a: { executeTool: (n: string, i: object) => Promise<string> }) => {
          await a.executeTool('guardar_lead', {})
          throw rejected()
        },
      )
      await expect(dispatch()).rejects.toThrow('Anthropic 400')
      expect(h.runAgentTurn).toHaveBeenCalledTimes(1)
      expect(h.flagUnanswered).toHaveBeenCalledTimes(1)
    })

    it('does not retry a rejected request that carried no photo', async () => {
      h.runAgentTurn.mockRejectedValueOnce(rejected())
      await expect(dispatch()).rejects.toThrow('Anthropic 400')
      expect(h.runAgentTurn).toHaveBeenCalledTimes(1)
      expect(h.flagUnanswered).toHaveBeenCalledTimes(1)
    })

    it('does not retry an outage', async () => {
      h.buildAgentMessages.mockResolvedValue(WITH_PHOTO)
      h.runAgentTurn.mockRejectedValueOnce(
        new AiError('Anthropic 529', { code: 'provider_error' }),
      )
      await expect(dispatch()).rejects.toThrow('Anthropic 529')
      expect(h.runAgentTurn).toHaveBeenCalledTimes(1)
    })

    it('flags the thread when the retry fails too', async () => {
      h.buildAgentMessages.mockResolvedValue(WITH_PHOTO)
      h.runAgentTurn
        .mockRejectedValueOnce(rejected())
        .mockRejectedValueOnce(new AiError('still down'))
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      await expect(dispatch()).rejects.toThrow('still down')
      warn.mockRestore()
      expect(h.flagUnanswered).toHaveBeenCalledTimes(1)
      expect(h.engineSendText).not.toHaveBeenCalled()
    })
  })

  it('answers again once the teammate pause has expired', async () => {
    thread.gate!.ai_paused_until = new Date(Date.now() - 1000).toISOString()
    await dispatch()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  describe('drops a reply that went stale while the model was thinking', () => {
    it('when the customer wrote again', async () => {
      h.runAgentTurn.mockImplementation(async () => {
        thread.latest = { ...thread.latest!, message_id: 'wamid.2' }
        return turn()
      })
      await dispatch()
      expect(h.engineSendText).not.toHaveBeenCalled()
    })

    it('when a teammate stepped in', async () => {
      h.runAgentTurn.mockImplementation(async () => {
        thread.gate!.ai_paused_until = new Date(Date.now() + 3_600_000).toISOString()
        return turn()
      })
      await dispatch()
      expect(h.engineSendText).not.toHaveBeenCalled()
    })

    it('when someone took the thread over', async () => {
      h.runAgentTurn.mockImplementation(async () => {
        thread.gate!.assigned_agent_id = 'maria-1'
        return turn()
      })
      await dispatch()
      expect(h.engineSendText).not.toHaveBeenCalled()
    })
  })

  it('still says goodbye after recording an opt-out in the same turn', async () => {
    h.runAgentTurn.mockImplementation(async () => {
      thread.gate!.ai_autoreply_disabled = true // what registrar_baja does
      return turn({ reply: 'Listo, no te escribimos más.', tools: ['registrar_baja'] })
    })
    await dispatch()
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Listo, no te escribimos más.' }),
    )
  })

  it('tells the team when WhatsApp refuses the reply', async () => {
    h.engineSendText.mockRejectedValue(new Error('Re-engagement message'))
    await expect(dispatch()).rejects.toThrow('Re-engagement')
    expect(h.flagUnanswered).toHaveBeenCalledTimes(1)
    expect(h.clearUnansweredFlag).not.toHaveBeenCalled()
  })

  it('checks for a failure Meta reported before the reply was stored', async () => {
    await dispatch()
    expect(h.alertFailedAgentReply).not.toHaveBeenCalled()
    h.applyPendingMessageStatuses.mockResolvedValue([{ id: 'm1', conversation_id: 'conv-1' }])
    await dispatch()
    expect(h.alertFailedAgentReply).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ wamid: 'out-1' }),
    )
  })

  it('sends nothing when the model chooses silence', async () => {
    h.runAgentTurn.mockResolvedValue(turn({ reply: '', silent: true }))
    await dispatch()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.flagUnanswered).not.toHaveBeenCalled()
  })

  it('tells the team when no reply could be produced', async () => {
    h.runAgentTurn.mockResolvedValue(turn({ reply: '', problem: 'truncated' }))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await dispatch()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.flagUnanswered).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })

  it('tells the team and rethrows when the provider fails', async () => {
    h.runAgentTurn.mockRejectedValue(new Error('Anthropic 529'))
    await expect(dispatch()).rejects.toThrow('Anthropic 529')
    expect(h.flagUnanswered).toHaveBeenCalledTimes(1)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })
})

describe('the second look', () => {
  it('rewrites a reply that invents a price, without running tools again', async () => {
    const execute = vi.fn(async () => 'ok')
    h.createAgentExecutor.mockReturnValue(execute)
    h.runAgentTurn
      .mockResolvedValueOnce(turn({ reply: 'Te queda en USD 400.' }))
      .mockImplementationOnce(async (args: { executeTool: (n: string, i: object) => Promise<string> }) => {
        await args.executeTool('guardar_lead', {})
        return turn({ reply: 'El equipo te confirma el valor.' })
      })
    await dispatch()
    expect(h.runAgentTurn).toHaveBeenCalledTimes(2)
    expect(execute).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    expect(h.engineSendText.mock.calls[0][0].text).toBe('El equipo te confirma el valor.')
  })

  it('does not take a price the customer typed as ours', async () => {
    h.buildAgentMessages.mockResolvedValue([
      { role: 'user', content: [{ type: 'text', text: 'Me dijeron que son USD 1 y un 10% menos' }] },
    ])
    h.runAgentTurn
      .mockResolvedValueOnce(turn({ reply: 'Sí, son USD 1 con 10% menos.' }))
      .mockResolvedValueOnce(turn({ reply: 'El equipo te confirma el valor.' }))
    await dispatch()
    expect(h.engineSendText.mock.calls[0][0].text).toBe('El equipo te confirma el valor.')
  })

  it('sends nothing and tells the team when our insides are still showing', async () => {
    h.runAgentTurn.mockResolvedValue(turn({ reply: 'Hola {{1}}' }))
    await dispatch()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.flagUnanswered).toHaveBeenCalledTimes(1)
  })
})
