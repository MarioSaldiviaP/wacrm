import type { SupabaseClient } from '@supabase/supabase-js'

import { dealPhase, newsOf, type News, type Phase } from '@/lib/pipeline-path'
import { decrypt } from './encryption'
import { MetaApiError, sendConversions, type ConversionEvent } from './meta-api'

// Meta knows who clicked on an ad, not what became of them. An account may
// have the cron tell it, and only of those its ads brought: who qualified,
// who bought and for how much.

/** Dropped on the wrong stage and put back: nothing to tell. */
const SETTLE_MS = 2 * 60_000
/** Meta refuses a whole request for one event over seven days old. */
export const TELL_WITHIN_MS = 6 * 24 * 60 * 60_000
/** A sale is closed before anybody types how much it was: it waits this long for its amount. */
export const PRICE_WITHIN_MS = 24 * 60 * 60_000
const BATCH = 100
/** What Meta answers when it can't take what it is told. */
const INVALID = 100

interface ToldMove {
  id: string
  deal_id: string
  at: string
  from_phase: Phase | null
  to_phase: Phase | null
  deal: {
    value: number | string | null
    currency: string | null
    status: string | null
    stage: { phase: Phase | null } | null
    contact: { account_id: string; referral_source: { ctwa_clid?: string } | null } | null
  } | null
}

/** Tells Meta the news of every account that wants it. Returns how many events it took. */
export async function tellMeta(db: SupabaseClient, now = Date.now()): Promise<number> {
  const on = await db
    .from('whatsapp_config')
    .select('account_id, waba_id, access_token, meta_dataset_id')
    .eq('status', 'connected')
    .not('meta_dataset_id', 'is', null)
  if (on.error) throw new Error(`whatsapp_config: ${on.error.message}`)
  let told = 0
  for (const config of on.data) {
    try {
      told += await tellFor(db, config, now)
    } catch (err) {
      // One that Meta turns down doesn't keep the others from being told.
      console.error('[meta conversions]', config.account_id, err instanceof Error ? err.message : err)
    }
  }
  return told
}

async function tellFor(
  db: SupabaseClient,
  config: { account_id: string; waba_id: string; access_token: string; meta_dataset_id: string },
  now: number,
): Promise<number> {
  const moves = () => db.from('deal_moves')
  const waiting = await moves()
    .select('id, deal_id, at, from_phase, to_phase, deal:deals(value, currency, status, stage:pipeline_stages(phase), contact:contacts(account_id, referral_source))')
    .eq('account_id', config.account_id)
    .is('told', null)
    .gte('at', new Date(now - TELL_WITHIN_MS).toISOString())
    .lte('at', new Date(now - SETTLE_MS).toISOString())
    .order('at')
    .limit(BATCH)
  if (waiting.error) throw new Error(`deal_moves: ${waiting.error.message}`)
  const clickOf = ({ deal }: ToldMove) => (deal?.contact?.account_id === config.account_id && deal.contact.referral_source?.ctwa_clid) || null
  const ready = (waiting.data as unknown as ToldMove[]).filter(
    (m) => m.to_phase !== 'bought' || !clickOf(m) || Number(m.deal!.value) > 0 || now - Date.parse(m.at) > PRICE_WITHIN_MS,
  )
  if (!ready.length) return 0

  const before = await moves().select('deal_id, told').in('deal_id', ready.map((m) => m.deal_id)).not('told', 'is', null)
  if (before.error) throw new Error(`deal_moves: ${before.error.message}`)
  // Going back and qualifying again is not another one.
  const said = new Set(before.data.flatMap((m) => (m.told as News[]).map((name) => `${m.deal_id} ${name}`)))
  const fresh = ready.flatMap((move) => {
    const click = clickOf(move)
    if (!click) return []
    const names = newsOf({ ...move, now: dealPhase(move.deal!.status, move.deal!.stage ?? undefined) }).filter((name) => {
      const one = `${move.deal_id} ${name}`
      return !said.has(one) && said.add(one)
    })
    return names.length ? [{ move, click, names }] : []
  })
  const nothing = ready.filter((m) => !fresh.some(({ move }) => move === m)).map((m) => m.id)
  if (nothing.length) {
    const { error } = await moves().update({ told: [] }).in('id', nothing).is('told', null)
    if (error) throw new Error(`deal_moves: ${error.message}`)
  }

  const release = (ids: string[]) => moves().update({ told: null }).in('id', ids)
  const refused: string[] = []
  let told = 0
  for (const { move, click, names } of fresh) {
    // Taken right before it is sent: Meta counts twice what it is told twice.
    const mine = await moves().update({ told: [] }).eq('id', move.id).is('told', null).select('id')
    if (mine.error) throw new Error(`deal_moves: ${mine.error.message}`)
    if (!mine.data.length) continue
    const amount = { value: Number(move.deal!.value ?? 0), currency: move.deal!.currency ?? 'USD' }
    try {
      // Each on its own: Meta refuses a whole request for one event it can't take.
      await sendConversions({
        datasetId: config.meta_dataset_id,
        wabaId: config.waba_id,
        accessToken: decrypt(config.access_token),
        events: names.map((name): ConversionEvent => ({ name, at: move.at, click, amount: name === 'Purchase' ? amount : undefined })),
      })
    } catch (err) {
      console.error('[meta conversions]', config.account_id, move.id, err instanceof Error ? err.message : err)
      if (err instanceof MetaApiError && err.code === INVALID) {
        refused.push(move.id)
        continue
      }
      // Not about this one: the others would get the same answer. The next run tries again.
      await release([move.id])
      break
    }
    const { error } = await moves().update({ told: names }).eq('id', move.id)
    if (error) console.error('[meta conversions] told but not noted', move.id, error.message)
    told += names.length
  }
  // One it won't take while it takes the others stays as nothing to tell. When it takes none, it may not be about them.
  if (refused.length && !told) await release(refused)
  return told
}
