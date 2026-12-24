import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'

import { SheetPage } from '@/components/sheets/sheet-page'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { cookieName, isSlug, shareToken } from '@/lib/sheets/access'
import { contentFor, openSheet, sharedBy, visitor } from '@/lib/sheets/portal'

export const dynamic = 'force-dynamic'

/** What a chat shows of the link: nothing of whoever it is for. */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Sheet')
  const about = { title: t('title'), description: t('preview') }
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  return { ...about, metadataBase: site ? new URL(site) : undefined, openGraph: { ...about, type: 'website' } }
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ via?: string | string[] }>
}) {
  const [{ slug }, { via }] = await Promise.all([params, searchParams])
  const db = supabaseAdmin()
  const sheet = isSlug(slug) ? await openSheet(db, slug) : null
  if (!sheet) notFound()

  const person = await visitor(db, sheet, (await cookies()).get(cookieName(slug))?.value)
  const help = sheet.content.host.phone
  if (!person?.name) {
    const share = person ? null : await sharedBy(db, sheet, via)
    return <SheetPage slug={slug} via={typeof via === 'string' ? via : undefined} from={share?.person.name ?? undefined} help={help} nameless={Boolean(person)} visit={null} />
  }
  const hears = person.hears && Boolean(sheet.call?.has_audio)
  return (
    <SheetPage
      slug={slug}
      visit={{
        person: { name: person.name, email: person.email, owner: person.role === 'owner', phone: person.phone, wantsOwn: person.wants_own, answers: person.answers },
        content: contentFor(sheet.content, person),
        hears,
        links: { plain: shareToken(slug, person.id, false), audio: hears ? shareToken(slug, person.id, true) : null },
      }}
    />
  )
}
