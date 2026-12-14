import { describe, expect, it } from 'vitest'
import { busiestPipelineId } from './busiest'

const P = [{ id: 'starter' }, { id: 'ventas' }, { id: 'otro' }]
const deals = (...ids: (string | null)[]) => ids.map((pipeline_id) => ({ pipeline_id }))

describe('busiestPipelineId', () => {
  it('opens on the pipeline that has the open deals', () => {
    expect(busiestPipelineId(P, deals('ventas', 'ventas', 'otro'))).toBe('ventas')
  })
  it('keeps the first pipeline when nothing has deals, or on a tie', () => {
    expect(busiestPipelineId(P, [])).toBe('starter')
    expect(busiestPipelineId(P, deals('starter', 'ventas'))).toBe('starter')
    expect(busiestPipelineId(P, deals('otro', 'ventas'))).toBe('ventas')
  })
  it('ignores deals of a pipeline that is not listed, and deals with none', () => {
    expect(busiestPipelineId(P, deals('gone', 'gone', null, 'otro'))).toBe('otro')
  })
  it('has nothing to pick without pipelines', () => {
    expect(busiestPipelineId([], deals('ventas'))).toBeNull()
  })
})
