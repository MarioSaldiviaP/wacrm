import type { SupabaseClient } from '@supabase/supabase-js'

import { brandOf, type BrandId } from '@/lib/brand'
import { getT } from '@/lib/i18n/translate'
import { sendMail } from '@/lib/mail'
import { adminsOf } from '@/lib/notifications/team'
import { busiestPipelineId } from '@/lib/pipelines/busiest'
import { PIN_MINUTES, readSession, readShare } from './access'
import { missingOf, readSheet, type SheetContent } from './sheet'

// ============================================================
// A sheet opened by its link. Whoever comes in is not a user of the CRM:
// the server reads for them with the service role, after checking their
// cookie, and hands over only this sheet. What they leave — their email,
// their name, their answers — becomes a contact and a deal of the account
// the sheet belongs to.
// ============================================================

const t = getT('Sheet')

export interface Sheet {
  id: string
  account_id: string
  call_id: string | null
  slug: string
  content: SheetContent
  call: { account_id: string; conversation_id: string; audio_path: string | null; has_audio: boolean } | null
}
export interface Person {
  id: string
  sheet_id: string
  account_id: string
  email: string
  name: string | null
  phone: string | null
  /** What they do in their business. */
  job: string | null
  role: 'owner' | 'guest'
  invited_by: string | null
  hears: boolean
  contact_id: string | null
  answers: Record<string, string>
  wants_own: boolean
  entered_at: string | null
  /** The user the demo is opened with (see ./guest). */
  demo_user: string | null
}
const PERSON = 'id, sheet_id, account_id, email, name, phone, job, role, invited_by, hears, contact_id, answers, wants_own, entered_at, demo_user'

const fail = (what: string, error: { message: string } | null) => {
  if (error) throw new Error(`${what}: ${error.message}`)
}

/** The sheet behind a link, while the account keeps it on. */
export async function openSheet(db: SupabaseClient, slug: string): Promise<Sheet | null> {
  const { data, error } = await db
    .from('call_sheets')
    .select('id, account_id, call_id, slug, content, call:voice_calls(account_id, conversation_id, audio_path, has_audio)')
    .eq('slug', slug)
    .eq('live', true)
    .maybeSingle()
  fail('call_sheets', error)
  if (!data) return null
  const row = data as unknown as Omit<Sheet, 'content'> & { content: unknown }
  return { ...row, content: readSheet(row.content) }
}

async function findPerson(db: SupabaseClient, sheetId: string, by: 'id' | 'email', value: string): Promise<Person | null> {
  const { data, error } = await db.from('sheet_people').select(PERSON).eq('sheet_id', sheetId).eq(by, value).maybeSingle()
  fail('sheet_people', error)
  return data as Person | null
}
export const personByEmail = (db: SupabaseClient, sheet: Sheet, email: string) => findPerson(db, sheet.id, 'email', email)

/** Who a cookie lets in, or null. */
export async function visitor(db: SupabaseClient, sheet: Sheet, cookie: string | undefined): Promise<Person | null> {
  const id = readSession(sheet.slug, cookie)
  return id ? findPerson(db, sheet.id, 'id', id) : null
}

/** Who shared the link, and whether the recording came along. */
export async function sharedBy(db: SupabaseClient, sheet: Sheet, via: unknown): Promise<{ person: Person; audio: boolean } | null> {
  const share = readShare(sheet.slug, via)
  const person = share && (await findPerson(db, sheet.id, 'id', share.from))
  return person && { person, audio: share.audio && person.hears }
}

/** Somebody asks to come in: the one we know by that email, or a new guest. */
export async function knock(db: SupabaseClient, sheet: Sheet, email: string, via: unknown): Promise<Person> {
  const [known, share] = await Promise.all([personByEmail(db, sheet, email), sharedBy(db, sheet, via)])
  if (known) {
    if (!share || known.role === 'owner') return known
    // They knew the link, and now somebody passed it on to them, maybe with the recording.
    const now = { hears: known.hears || share.audio, invited_by: known.invited_by ?? (share.person.id === known.id ? null : share.person.id) }
    fail('sheet_people', (await db.from('sheet_people').update(now).eq('id', known.id)).error)
    return { ...known, ...now }
  }
  const { data, error } = await db
    .from('sheet_people')
    .upsert(
      { sheet_id: sheet.id, account_id: sheet.account_id, email, invited_by: share?.person.id ?? null, hears: share?.audio ?? false },
      // Asked twice at once: the second finds the first.
      { onConflict: 'sheet_id,email' },
    )
    .select(PERSON)
    .single()
  fail('sheet_people', error)
  return data as Person
}

/** Says which email took the call. It hears the recording and is asked the questions. */
export async function setOwner(db: SupabaseClient, sheet: Pick<Sheet, 'id' | 'account_id'>, email: string, contact: { id: string; name: string | null; phone: string | null } | null) {
  const { data, error } = await db
    .from('sheet_people')
    .upsert(
      {
        sheet_id: sheet.id,
        account_id: sheet.account_id,
        email,
        role: 'owner',
        hears: true,
        ...(contact && { contact_id: contact.id, name: contact.name, phone: contact.phone || null }),
      },
      { onConflict: 'sheet_id,email' },
    )
    .select('id')
    .single()
  fail('sheet_people', error)
  // Whoever it said before: gone if it was a typo nobody used, one more guest if they came in.
  const others = () => ({ sheet_id: sheet.id, role: 'owner' })
  fail('sheet_people', (await db.from('sheet_people').delete().match(others()).neq('id', data!.id).is('entered_at', null)).error)
  fail('sheet_people', (await db.from('sheet_people').update({ role: 'guest' }).match(others()).neq('id', data!.id)).error)
}

/** What this person may see: what comes next is between the owner and us, and without the recording what was said doesn't travel either. */
export function contentFor(content: SheetContent, person: Pick<Person, 'hears' | 'role'>): SheetContent {
  return {
    ...content,
    steps: person.role === 'owner' ? content.steps : [],
    call: person.hears ? content.call : { ...content.call, turns: content.call.turns.map((turn) => ({ ...turn, text: '' })) },
  }
}

export async function track(db: SupabaseClient, person: Person, kind: 'entered' | 'listened' | 'demo' | 'shared' | 'answered' | 'wants') {
  const { error } = await db.from('sheet_events').insert({ sheet_id: person.sheet_id, account_id: person.account_id, person_id: person.id, kind })
  if (error) console.error('[sheet] event insert failed:', error.message)
}

export async function mailPin(to: string, pin: string, link: string, brand?: BrandId) {
  const line = t('letter.line', { minutes: PIN_MINUTES })
  await sendMail({
    to,
    as: brandOf(brand).name,
    subject: t('letter.subject', { pin }),
    text: `${pin}\n\n${line}\n${link}\n\n${t('letter.ignore')}`,
    // Digits apart to be read, together to be copied: the space is only drawn.
    html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#15202b;max-width:440px;padding:8px 4px">
<p style="font-size:44px;line-height:1.2;font-weight:700;letter-spacing:10px;margin:0 0 12px">${pin}</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 20px">${line}</p>
<p style="margin:0 0 24px"><a href="${link}" style="display:inline-block;background:#0f7a3d;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;padding:12px 18px;border-radius:8px">${t('letter.open')}</a></p>
<p style="font-size:13px;line-height:1.5;color:#5b6775;margin:0">${t('letter.ignore')}</p>
</div>`,
  })
}

// ---- in the CRM ---------------------------------------------

export async function tellTeam(db: SupabaseClient, { account_id, call_id }: Pick<Sheet, 'account_id' | 'call_id'>, person: Pick<Person, 'contact_id'>, title: string, body = '') {
  const team = await adminsOf(db, account_id)
  if (!team.length) return
  const { error } = await db.from('notifications').insert(
    team.map((user_id) => ({ account_id, user_id, type: 'sheet_opened', call_id, contact_id: person.contact_id, title, body: body.slice(0, 500) || null })),
  )
  if (error) console.error('[sheet] notification insert failed:', error.message)
}

/** `%` and `_` mean something else to a search. */
const literal = (value: string) => value.replace(/[\\%_]/g, '\\$&')

/**
 * The first time somebody gets in they are already a customer in the
 * making: a contact, a deal where the account works its deals, and a
 * notice for the team.
 */
export async function arrive(db: SupabaseClient, sheet: Sheet, person: Person): Promise<Person> {
  const { account_id } = sheet
  const { data: account, error } = await db.from('accounts').select('owner_user_id, default_currency').eq('id', account_id).single()
  fail('accounts', error)
  const user_id = (account as { owner_user_id: string }).owner_user_id
  const who = person.name || person.email
  const inviter = person.invited_by ? await findPerson(db, sheet.id, 'id', person.invited_by) : null

  let contact_id = person.contact_id
  if (!contact_id) {
    const { data: known, error: e } = await db
      .from('contacts')
      .select('id')
      .eq('account_id', account_id)
      .ilike('email', literal(person.email))
      .limit(1)
    fail('contacts', e)
    contact_id = (known?.[0]?.id as string | undefined) ?? null
  }
  if (!contact_id) {
    const { data: made, error: e } = await db
      .from('contacts')
      .insert({ account_id, user_id, phone: person.phone ?? '', name: who, email: person.email })
      .select('id')
      .single()
    fail('contacts', e)
    contact_id = (made as { id: string }).id
  }
  const entered_at = new Date().toISOString()
  fail('sheet_people', (await db.from('sheet_people').update({ contact_id, entered_at }).eq('id', person.id)).error)
  const here = { ...person, contact_id, entered_at }

  // From here on they are in; what fails is told in the log, not to them.
  const company = sheet.content.company
  const note_text = inviter ? t('crm.noteShared', { company, name: inviter.name || inviter.email }) : t('crm.note', { company })
  const { error: noNote } = await db.from('contact_notes').insert({ account_id, contact_id, user_id, note_text })
  if (noNote) console.error('[sheet] note insert failed:', noNote.message)
  await openDeal(db, { account_id, user_id, contact_id, title: who, currency: (account as { default_currency?: string }).default_currency ?? 'USD', notes: note_text })
  await tellTeam(
    db,
    sheet,
    here,
    person.role === 'owner' ? t('crm.opened', { who }) : t('crm.arrived', { who, company }),
    inviter ? t('crm.from', { name: inviter.name || inviter.email }) : '',
  )
  return here
}

/** A deal at the start of the pipeline in use, unless they already have one open. */
async function openDeal(db: SupabaseClient, deal: { account_id: string; user_id: string; contact_id: string; title: string; currency: string; notes: string }) {
  const own = (table: string, columns: string) => db.from(table).select(columns).eq('account_id', deal.account_id)
  const [{ data: pipelines }, { data: deals }] = await Promise.all([
    own('pipelines', 'id').order('created_at'),
    own('deals', 'pipeline_id, contact_id').eq('status', 'open').limit(1000),
  ])
  const open = (deals ?? []) as unknown as { pipeline_id: string; contact_id: string | null }[]
  if (open.some((d) => d.contact_id === deal.contact_id)) return
  const pipeline_id = busiestPipelineId((pipelines ?? []) as unknown as { id: string }[], open)
  if (!pipeline_id) return
  const { data: stage } = await db.from('pipeline_stages').select('id').eq('pipeline_id', pipeline_id).order('position').limit(1).maybeSingle()
  if (!stage) return
  const { error } = await db.from('deals').insert({ ...deal, pipeline_id, stage_id: stage.id, value: 0, status: 'open' })
  if (error) console.error('[sheet] deal insert failed:', error.message)
}

export interface Told {
  name?: string
  company?: string
  phone?: string
  job?: string
  wantsOwn?: boolean
  answers?: Record<string, string>
}

const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** What they can tell us, from whatever was sent. */
export function readTold(raw: unknown, content: SheetContent): Told {
  const o = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const phone = line(o.phone, 40)
  const given = (o.answers && typeof o.answers === 'object' ? o.answers : {}) as Record<string, unknown>
  // Only the options that were offered.
  const answers = content.questions.flatMap((q) => (q.options.includes(given[q.id] as string) ? [[q.id, given[q.id] as string]] : []))
  return {
    name: line(o.name, 120) || undefined,
    company: line(o.company, 120) || undefined,
    phone: phone.replace(/\D/g, '').length >= 8 ? phone : undefined,
    job: line(o.job, 120) || undefined,
    wantsOwn: o.wantsOwn === true || undefined,
    answers: answers.length ? Object.fromEntries(answers) : undefined,
  }
}

/** Keeps what they told us: on the sheet all of it, and on their contact who they are. */
export async function tell(db: SupabaseClient, sheet: Sheet, person: Person, told: Told): Promise<void> {
  const answers = { ...person.answers, ...told.answers }
  const next = {
    name: told.name ?? person.name,
    phone: told.phone ?? person.phone,
    job: told.job ?? person.job,
    wants_own: person.wants_own || Boolean(told.wantsOwn),
    answers,
  }
  fail('sheet_people', (await db.from('sheet_people').update(next).eq('id', person.id)).error)
  const who = next.name || person.email

  if (person.contact_id && (told.name || told.company || told.phone)) {
    const { data } = await db.from('contacts').select('name, company, phone').eq('id', person.contact_id).maybeSingle()
    const now = data as { name: string | null; company: string | null; phone: string } | null
    // What the team already wrote stays: this only fills what is missing.
    const patch = {
      ...(told.name && (!now?.name || now.name === person.email) && { name: told.name }),
      ...(told.company && !now?.company && { company: told.company }),
      ...(told.phone && !now?.phone && { phone: told.phone }),
    }
    if (Object.keys(patch).length) {
      let { error } = await db.from('contacts').update(patch).eq('id', person.contact_id)
      if (error && 'phone' in patch) {
        // Another contact already has that number: keep the rest; the number is on the sheet.
        delete patch.phone
        error = Object.keys(patch).length ? (await db.from('contacts').update(patch).eq('id', person.contact_id)).error : null
      }
      if (error) console.error('[sheet] contact update failed:', error.message)
    }
    if (told.name || told.company) {
      // The deal was opened with their email for a name.
      await db.from('deals').update({ title: told.company || told.name }).eq('contact_id', person.contact_id).eq('title', person.email)
    }
  }

  if (person.role === 'owner' && !missingOf({ ...person, ...next }).length && missingOf(person).length) {
    await tellTeam(db, sheet, person, t('crm.profile', { who }), `${next.job} · ${next.phone}`)
  }
  if (told.wantsOwn && !person.wants_own) {
    await track(db, person, 'wants')
    await tellTeam(db, sheet, person, t('crm.wants', { who }), next.phone ?? person.email)
  }
  const all = sheet.content.questions
  const done = (given: Record<string, string>) => all.length > 0 && all.every((q) => given[q.id])
  if (done(answers) && !done(person.answers)) {
    await track(db, person, 'answered')
    await tellTeam(db, sheet, person, t('crm.answered', { who }), all.map((q) => answers[q.id]).join(' · '))
  }
}
