'use client'

import { useCallback, useState, type ReactNode } from 'react'

import { ContactDetailView } from '@/components/contacts/contact-detail-view'
import type { ClientFile, Stage } from '@/lib/clients/file'
import { morph } from '@/lib/morph'
import { ClientCard } from './client-card'
import { ClientFileDialog } from './client-file'

/** People as cards; each one opens into its file. */
export function ClientGrid({
  files,
  stages,
  now,
  side,
  onChanged,
}: {
  files: ClientFile[]
  stages: Stage[]
  now: number
  side: (file: ClientFile) => ReactNode
  onChanged: () => void
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const at = files.findIndex((f) => f.id === openId)

  const step = useCallback(
    (by: 1 | -1) => setOpenId((id) => {
      const i = files.findIndex((f) => f.id === id)
      return i < 0 ? id : files[(i + by + files.length) % files.length].id
    }),
    [files],
  )

  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {files.map((f, i) => (
          <li key={f.id}>
            <ClientCard file={f} now={now} index={i} open={f.id === openId} onOpen={() => morph(() => setOpenId(f.id))} side={side(f)} />
          </li>
        ))}
      </ul>
      {at >= 0 && (
        <ClientFileDialog
          file={files[at]}
          stages={stages}
          now={now}
          onClose={() => morph(() => setOpenId(null))}
          onStep={step}
          onEdit={() => {
            setEditing(openId)
            setOpenId(null)
          }}
        />
      )}
      <ContactDetailView open={!!editing} onOpenChange={(open) => !open && setEditing(null)} contactId={editing} onUpdated={onChanged} />
    </>
  )
}
