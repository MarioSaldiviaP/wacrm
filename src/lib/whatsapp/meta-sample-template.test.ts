import { describe, expect, it } from 'vitest'
import { isMetaSampleTemplate } from './meta-sample-template'

describe('isMetaSampleTemplate', () => {
  it("recognises Meta's sample whatever the casing", () => {
    expect(isMetaSampleTemplate('hello_world')).toBe(true)
    expect(isMetaSampleTemplate(' Hello_World ')).toBe(true)
  })
  it('leaves every other template alone', () => {
    for (const name of ['hello_world_2', 'hello', 'reactivacion_demo', '', null, undefined, 7]) {
      expect(isMetaSampleTemplate(name)).toBe(false)
    }
  })
})
