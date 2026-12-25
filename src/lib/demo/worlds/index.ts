import type { IndustryId } from '../industries'
import type { DemoWorld } from '../world'
import { alimentos } from './alimentos'
import { clinicos } from './clinicos'
import { corredora } from './corredora'
import { ferreteria } from './ferreteria'

export const WORLDS: Record<IndustryId, DemoWorld> = { alimentos, ferreteria, clinicos, corredora }

export { attendsVisits, demoErp, demoReply, demoRows } from '../world'
