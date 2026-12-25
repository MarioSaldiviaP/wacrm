'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ArrowLeft, PhoneOff, RefreshCw, Route } from 'lucide-react'
import { toast } from 'sonner'

import { EmptyState } from '@/components/dashboard/empty-state'
import { Skeleton } from '@/components/dashboard/skeleton'
import { Title } from '@/components/layout/title'
import { CallSheet } from '@/components/sheets/call-sheet'
import { SheetPanel, type SheetReader } from '@/components/sheets/sheet-panel'
import { VoiceCurrent } from '@/components/sheets/voice-current'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Thinking } from '@/components/ui/thinking'
import { useCan } from '@/hooks/use-can'
import { readSheet } from '@/lib/sheets/sheet'
import { createClient } from '@/lib/supabase/client'
import type { TranscriptTurn } from '@/lib/voice/call-event'

interface Row {
  id: string
  has_audio: boolean
  duration_secs: number | null
  transcript: TranscriptTurn[]
  contact: { name: string | null; company: string | null } | null
  sheet: { id: string; slug: string; live: boolean; content: unknown } | null
}

const EVERY_MS = 12_000
const nothing: never[] = []
const silent = () => null

/** The sheet of one call, as its client sees it, and what they did with it. */
export default function CallSheetPage() {
  const { id } = useParams<{ id: string }>()
  const t = useTranslations('Calls')
  const tSheet = useTranslations('Sheet.admin')
  const canEdit = useCan('edit-settings')
  const [row, setRow] = useState<Row | null | undefined>()
  const [readers, setReaders] = useState<SheetReader[]>(nothing)
  const [writing, setWriting] = useState(false)
  const [sure, setSure] = useState(false)

  const load = useCallback(async () => {
    const { data } = await createClient()
      .from('voice_calls')
      .select('id, has_audio, duration_secs, transcript, contact:contacts(name, company), sheet:call_sheets(id, slug, live, content)')
      .eq('id', id)
      .maybeSingle()
    setRow((data as unknown as Row) ?? null)
  }, [id])
  const sheetId = row?.sheet?.id
  const loadReaders = useCallback(async () => {
    if (!sheetId) return
    const { data } = await createClient()
      .from('sheet_people')
      .select('id, name, email, phone, job, role, invited_by, contact_id, answers, created_at, events:sheet_events(kind, at)')
      .eq('sheet_id', sheetId)
      .order('created_at')
    if (data) setReaders(data as unknown as SheetReader[])
  }, [sheetId])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])
  useEffect(() => {
    // Somebody may be reading it right now.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadReaders()
    const timer = window.setInterval(() => void loadReaders(), EVERY_MS)
    return () => window.clearInterval(timer)
  }, [loadReaders])

  const content = useMemo(() => (row?.sheet ? readSheet(row.sheet.content) : null), [row])
  const call = useMemo(
    () => row && { at: '', agent: '', seconds: row.duration_secs || 60, turns: row.transcript },
    [row],
  )

  const write = async () => {
    setWriting(true)
    const res = await fetch('/api/sheets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ callId: id }) }).catch(() => null)
    const { error } = ((await res?.json().catch(() => null)) ?? {}) as { error?: string }
    if (res?.ok) await Promise.all([load(), loadReaders()])
    else toast.error(tSheet(error === 'not_configured' || error === 'not_anthropic' || error === 'key_unreadable' ? 'needsAi' : error === 'silent' ? 'nobodyTalked' : 'writeFailed'))
    setWriting(false)
  }

  if (row === undefined) return <Skeleton className="h-[34rem] rounded-xl" />
  if (!row) return <EmptyState icon={PhoneOff} title={t('loadFailed')} />
  const talked = row.transcript.some((turn) => turn.role === 'user')
  return (
    <div className="space-y-5">
      {/* From lg up the bar above leads back. */}
      <Link href={`/calls?id=${row.id}`} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground lg:hidden">
        <ArrowLeft className="size-4" />
        {t('title')}
      </Link>
      {content && row.sheet ? (
        <CallSheet
          content={content}
          whose={[content.person, content.company].filter(Boolean).join(' · ')}
          actions={canEdit && (writing ? <Thinking label={tSheet('writing')} /> : (
            <Button variant="outline" onClick={() => setSure(true)}>
              <RefreshCw />
              {tSheet('rewrite')}
            </Button>
          ))}
          first={<SheetPanel sheet={row.sheet} content={content} readers={readers} onChanged={() => Promise.all([load(), loadReaders()])} />}
          audio={row.has_audio ? `/api/voice/calls/${row.id}/audio` : null}
          answers={readers.find((r) => r.role === 'owner')?.answers}
        />
      ) : (
        <section className="overflow-hidden rounded-xl bg-card px-4 pt-10 pb-12 text-center ring-1 ring-foreground/10">
          <Title>{row.contact?.name || t('unknown')}</Title>
          {talked && call && (
            <div className="mt-4 h-44">
              <VoiceCurrent call={call} falls={nothing} stages={1} second={silent} />
            </div>
          )}
          <p className="mx-auto max-w-md px-4 text-sm text-pretty text-muted-foreground">{tSheet(talked ? 'writeHint' : 'nobodyTalked')}</p>
          {talked && canEdit && (
            <div className="mt-5 flex h-10 items-center justify-center">
              {writing ? (
                <Thinking label={tSheet('writing')} />
              ) : (
                <Button onClick={() => void write()} className="h-10 px-4">
                  <Route />
                  {tSheet('write')}
                </Button>
              )}
            </div>
          )}
        </section>
      )}
      <AlertDialog open={sure} onOpenChange={setSure}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tSheet('again.title')}</AlertDialogTitle>
            <AlertDialogDescription>{tSheet('again.text')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tSheet('again.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setSure(false)
                void write()
              }}
            >
              {tSheet('again.go')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
