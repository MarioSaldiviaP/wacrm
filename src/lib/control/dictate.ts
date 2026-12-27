// Dictation with the browser's own ears. Where it has none (Firefox), there is no button.

interface Ears {
  lang: string
  interimResults: boolean
  start(): void
  stop(): void
  abort(): void
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}
type Scope = { SpeechRecognition?: new () => Ears; webkitSpeechRecognition?: new () => Ears }

const ears = () => (typeof window === 'undefined' ? undefined : ((window as Scope).SpeechRecognition ?? (window as Scope).webkitSpeechRecognition))
export const canDictate = () => !!ears()

/**
 * Listens to one sentence. `heard` gets it as it is said; `done`, the whole
 * of it once they go quiet, or what went wrong. Returns how to stop: keeping what was said, or not.
 */
export function dictate(lang: string, heard: (text: string) => void, done: (text: string, error?: string) => void) {
  const it = new (ears()!)()
  let said = ''
  let error: string | undefined
  it.lang = lang === 'es' ? 'es-CL' : lang
  it.interimResults = true
  it.onresult = ({ results }) => heard((said = Array.from(results, (r) => r[0].transcript).join('')))
  it.onerror = (e) => void (error = e.error)
  // Once: an engine that ends twice does not ask twice.
  it.onend = () => {
    it.onend = it.onresult = null
    done(said.trim(), error)
  }
  it.start()
  return {
    finish: () => it.stop(),
    cancel: () => {
      it.onend = it.onresult = null
      it.abort()
    },
  }
}
