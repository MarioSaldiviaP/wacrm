'use client'

import { useCallback, useState } from 'react'

import { ContactDetailView } from '@/components/contacts/contact-detail-view'
import type { ClientFile, Stage } from '@/lib/clients/file'
import { morph } from '@/lib/morph'
import { ClientFileDialog } from './client-file'

/** The file on screen, if any, over the list it belongs to. */
export function ClientFiles({
  files,
  stages,
  now,
  openId,
  setOpenId,
  onChanged,
}: {
  files: ClientFile[]
  stages: Stage[]
  now: number
  openId: string | null
  setOpenId: (id: string | null) => void
  onChanged: () => void
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const at = files.findIndex((f) => f.id === openId)
  const step = useCallback(
    (by: 1 | -1) => {
      if (at >= 0) setOpenId(files[(at + by + files.length) % files.length].id)
    },
    [at, files, setOpenId],
  )
  return (
    <>
      {at >= 0 && (
        <ClientFileDialog
          file={files[at]}
          stages={stages}
          now={now}
          onClose={() => morph(() => setOpenId(null))}
          onStep={step}
          onChanged={onChanged}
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
