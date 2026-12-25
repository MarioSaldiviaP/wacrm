'use client'

import { useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'

import { Button } from '@/components/ui/button'
import type { ClientFile, Stage } from '@/lib/clients/file'
import { morph } from '@/lib/morph'
import { ClientCard } from './client-card'
import { ClientFiles } from './client-files'

const PAGE = 60

/** People as cards; each one opens into its file. */
export function ClientGrid({
  files,
  stages,
  now,
  needy,
  side,
  onChanged,
  initialOpen = null,
}: {
  files: ClientFile[]
  stages: Stage[]
  now: number
  /** Who needs something in this list, besides what each file says. */
  needy?: ReadonlySet<string>
  side: (file: ClientFile) => ReactNode
  onChanged: () => void
  initialOpen?: string | null
}) {
  const t = useTranslations('Clients')
  const [openId, setOpenId] = useState<string | null>(initialOpen)
  const [pages, setPages] = useState(1)
  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {files.slice(0, pages * PAGE).map((f, i) => (
          <li key={f.id}>
            <ClientCard file={f} now={now} index={i} open={f.id === openId} needy={needy?.has(f.id)} onOpen={() => morph(() => setOpenId(f.id))} side={side(f)} />
          </li>
        ))}
      </ul>
      {files.length > pages * PAGE && (
        <div className="mt-4 text-center">
          <Button variant="outline" onClick={() => setPages(pages + 1)}>{t('more')}</Button>
        </div>
      )}
      <ClientFiles files={files} stages={stages} now={now} openId={openId} setOpenId={setOpenId} onChanged={onChanged} />
    </>
  )
}
