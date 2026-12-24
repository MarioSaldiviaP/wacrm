import { expect, it } from 'vitest'

import { captionsOf, tidy, voiceShape } from './voice'

it('takes out the stumbles and leaves the words', () => {
  expect(tidy('Eh, es, es, es la coordinación, em, y el produ-- producto .')).toBe('es la coordinación, y el producto.')
  expect(tidy('Muy muy bueno. Esa sala, no la otra')).toBe('Muy bueno. Esa sala, no la otra')
})

it('cuts what is said into pieces, in order and inside its turn', () => {
  const text = 'Hoy la entrada de los interesados es por campañas, y después alguien del equipo los llama uno por uno, cuando puede.'
  const pieces = captionsOf([{ role: 'user', text, at: 10 }, { role: 'agent', text: 'Claro.', at: 20 }], 25, 60)
  expect(pieces.slice(0, -1).map((p) => p.text).join(' ')).toBe(text)
  expect(pieces.every((p) => p.text.length <= 60)).toBe(true)
  const at = pieces.map((p) => p.at)
  expect(at).toEqual([...at].sort((a, b) => a - b))
  expect(pieces.filter((p) => p.role === 'user').every((p) => p.at >= 10 && p.at < 20)).toBe(true)
  expect(pieces.at(-1)).toMatchObject({ role: 'agent', at: 20 })
})

it('opens the voice where there is one and says whose it is', () => {
  const turns = [{ role: 'agent' as const, text: 'a', at: 0 }, { role: 'user' as const, text: 'b', at: 50 }]
  const { open, theirs } = voiceShape({ at: '', agent: '', seconds: 100, turns, peaks: [...Array(50).fill(90), ...Array(50).fill(0)] }, 101)
  expect(open[20]).toBeGreaterThan(0.8)
  expect(open[80]).toBe(0)
  expect([theirs[20], theirs[80]]).toEqual([0, 1])
  // Not measured: still something between nothing and everything.
  const guessed = voiceShape({ at: '', agent: '', seconds: 100, turns }, 101).open
  expect(guessed.every((v) => v >= 0 && v <= 1) && guessed.some((v) => v > 0.3)).toBe(true)
})
