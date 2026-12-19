// ============================================================
// Tunables for sales-agent mode.
//
// Kept apart from `../defaults` (the draft / auto-reply scaffold) so
// the config loader can import them without pulling the tool
// definitions along.
// ============================================================

export const AGENT_DEFAULTS = {
  /** Wait this long for the customer to finish a burst of messages. */
  debounceSeconds: 4,
  /** Stay quiet on a thread this long after a teammate writes in it. */
  humanPauseHours: 12,
  timezone: 'America/Santiago',
} as const

/** Messages API version that carries `output_config.effort`. */
export const AGENT_ANTHROPIC_VERSION = '2026-10-21'

/**
 * Output budget per call. Covers the model's thinking as well as the
 * reply — the script, not this number, keeps the WhatsApp message
 * short.
 */
export const AGENT_MAX_TOKENS = 4000

/** Tool round-trips allowed in one turn before we stop and answer. */
export const AGENT_MAX_TOOL_ROUNDS = 5

/** Recent messages fed to the model each turn. */
export const AGENT_CONTEXT_MESSAGES = 30

/**
 * Photos from the customer's newest burst that the model is shown. The
 * rest of the burst, and every older photo, stays a one-line
 * description.
 */
export const AGENT_MAX_IMAGES_PER_TURN = 3

/** Voice notes transcribed per turn, newest first. */
export const AGENT_MAX_AUDIOS_PER_TURN = 5

/** WhatsApp's own limit for an audio message. */
export const AGENT_MAX_AUDIO_BYTES = 16 * 1024 * 1024

/**
 * Largest photo attached to a request. The API takes 5 MB per image
 * measured after base64 grows it by a third; WhatsApp's own compression
 * keeps real photos far below this.
 */
export const AGENT_MAX_IMAGE_BYTES = 3_500_000

/**
 * Replies the agent may send on one thread in a rolling 24 hours. A
 * real sales chat never gets close; this only exists to stop two bots
 * answering each other from running up the account's key.
 */
export const AGENT_MAX_REPLIES_PER_DAY = 60

/**
 * Give up on further tool rounds once a turn has run this long, so the
 * webhook's `after()` block finishes inside the route's max duration.
 */
export const AGENT_TURN_BUDGET_MS = 45_000

/** The model writes exactly this when it must not answer at all. */
export const AGENT_SILENT_SENTINEL = 'NO_RESPONDER'

/** How a teammate's message is labelled in the transcript the model sees. */
export const AGENT_TEAM_LABEL = '[Respuesta del equipo]'

/** The earlier label, still honoured so scripts that mention it keep working. */
export const AGENT_TEAM_LABEL_ALIASES = ['[Respuesta de Mario]']
