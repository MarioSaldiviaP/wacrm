'use client'

import { useCallback, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'

import { Button } from '@/components/ui/button'
import type { ClientFile, Stage } from '@/lib/clients/file'
import { ClientCard } from './client-card'
import { ClientThread } from './client-thread'

const PAGE = 60

/** People as cards; each one opens into its line, in the place of the list. */
export function ClientGrid({
  files,
  stages,
  now,
  needy,
  side,
  onOpen,
  onChanged,
  initialOpen = null,
}: {
  files: ClientFile[]
  stages: Stage[]
  now: number
  /** Who needs something in this list, besides what each file says. */
  needy?: ReadonlySet<string>
  side: (file: ClientFile) => ReactNode
  /** Where the page itself has a line to open. */
  onOpen?: (id: string) => void
  onChanged: () => void
  initialOpen?: string | null
}) {
  const t = useTranslations('Clients')
  const [openId, setOpenId] = useState<string | null>(initialOpen)
  const [pages, setPages] = useState(1)
  const at = files.findIndex((f) => f.id === openId)
  const step = useCallback((by: 1 | -1) => setOpenId(files[(at + by + files.length) % files.length]?.id ?? null), [at, files])
  const close = useCallback(() => setOpenId(null), [])
  if (at >= 0) return <ClientThread who={{ file: files[at], stages }} now={now} onClose={close} onStep={step} onChanged={onChanged} />
  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {files.slice(0, pages * PAGE).map((f, i) => (
          <li key={f.id}>
            <ClientCard file={f} now={now} index={i} needy={needy?.has(f.id)} onOpen={() => (onOpen ? onOpen(f.id) : setOpenId(f.id))} side={side(f)} />
          </li>
        ))}
      </ul>
      {files.length > pages * PAGE && (
        <div className="mt-4 text-center">
          <Button variant="outline" onClick={() => setPages(pages + 1)}>{t('more')}</Button>
        </div>
      )}
    </>
  )
}
