// The browser's own voice: free, and enough to be read the briefing
// when the account has no voice agent.

const voiceFor = (lang: string) => {
  const voices = speechSynthesis.getVoices()
  const near = (code: string) => voices.find((v) => v.lang.replace('_', '-').toLowerCase().startsWith(code))
  return lang === 'es' ? (near('es-cl') ?? near('es-us') ?? near('es-mx') ?? near('es')) : near(lang)
}

/** About how long the text takes to read. */
const readingMs = (text: string) => 1500 + text.length * 65

/** Chrome hands out its voices a moment after the page asks for them. */
const voicesReady = () =>
  typeof speechSynthesis === 'undefined' || speechSynthesis.getVoices().length > 0
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        speechSynthesis.addEventListener('voiceschanged', () => resolve(), { once: true })
        setTimeout(resolve, 600)
      })

let finish: (() => void) | null = null

/** Resolves when it was said, or after the time it takes to read it if there is no voice. */
export async function speak(text: string, lang: string, wanted: () => boolean): Promise<void> {
  await voicesReady()
  if (!wanted()) return
  return new Promise((done) => {
    const resolve = () => {
      clearTimeout(limit)
      if (finish === resolve) finish = null
      done()
    }
    finish = resolve
    // Some browsers never report the end: the briefing must go on.
    let limit = setTimeout(resolve, readingMs(text) * 2)
    if (typeof speechSynthesis === 'undefined' || !voiceFor(lang)) {
      clearTimeout(limit)
      limit = setTimeout(resolve, readingMs(text))
      return
    }
    const line = new SpeechSynthesisUtterance(text)
    line.voice = voiceFor(lang)!
    line.lang = line.voice.lang
    line.onend = line.onerror = resolve
    speechSynthesis.speak(line)
  })
}

/** Stops what is being said; whoever waits for it goes on. */
export const hush = () => {
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel()
  finish?.()
}
