'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Columns3, Radio, X, Zap } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { ClientGrid } from '@/components/clients/client-grid'
import { Skeleton } from '@/components/dashboard/skeleton'
import { LineEnd } from '@/components/stream/stream-legend'
import { Button } from '@/components/ui/button'
import { useCan } from '@/hooks/use-can'
import { loadFiles, loadStages, type ClientFile, type Stage } from '@/lib/clients/file'
import type { Phase } from '@/lib/pipeline-path'
import { createClient } from '@/lib/supabase/client'

/** An automation that getting to a stage starts. */
export interface StageStart {
  id: string
  name: string
  phase: Phase | null
}
export const startsAt = (starts: StageStart[], stage: { phase: Phase | null }) => (stage.phase ? starts.filter((a) => a.phase === stage.phase) : [])

/** Who is behind one stage of the pipeline's funnel: those stopped in it come first, then the ones still there. */
export function StagePeople({
  stage,
  starts,
  settled = false,
  stopped,
  stageOf,
  onOpen,
  onBoard,
  onClose,
  onChanged,
}: {
  stage: { id: string; name: string; phase: Phase | null; people: string[] }
  starts: StageStart[]
  /** It was there from the start: the page doesn't go to it. */
  settled?: boolean
  /** The contacts nobody takes forward from this stage. */
  stopped: ReadonlySet<string>
  /** Which stage a contact's deal sits in now. */
  stageOf: Map<string, { id: string; name: string }>
  /** Their line, by contact. */
  onOpen: (id: string) => void
  onBoard: () => void
  onClose: () => void
  onChanged: () => void
}) {
  const t = useTranslations('Pipelines.people')
  const canSend = useCan('send-messages')
  const here = startsAt(starts, stage)
  const [data, setData] = useState<{ files: ClientFile[]; stages: Stage[]; now: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLElement>(null)
  const ids = [...stage.people].sort((a, b) => Number(stopped.has(b)) - Number(stopped.has(a))).join(',')

  const load = useCallback(async () => {
    try {
      const db = createClient()
      const [files, stages] = await Promise.all([loadFiles(db, ids ? ids.split(',') : []), loadStages(db)])
      setData({ files, stages, now: Date.now() })
      setFailed(false)
    } catch (err) {
      console.error('[stage people]', err)
      setFailed(true)
    }
  }, [ids])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])
  const ready = !!data
  useEffect(() => {
    if (!settled) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [stage.id, settled, ready])

  const still = stage.people.filter((id) => stageOf.get(id)?.id === stage.id).length
  return (
    <section ref={ref} aria-label={stage.name} className="rise scroll-mt-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">{stage.name}</h2>
          <p className="text-xs text-muted-foreground">{t('summary', { reached: stage.people.length, still })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {/* What happens to whoever gets here. */}
          {here.map((a) => (
            <Link key={a.id} href={`/automations/${a.id}/edit`} title={t('sets')} className="pill">
              <Zap aria-hidden className="size-3.5 text-primary" />
              {a.name}
            </Link>
          ))}
          {!here.length && stage.phase && canSend && (
            <Link href={`/automations/new?phase=${stage.phase}`} className="pill">
              <Zap aria-hidden className="size-3.5" />
              {t('setUp')}
            </Link>
          )}
          {canSend && still > 0 && (
            <Link href={`/broadcasts/new?stage=${stage.id}`} className="pill">
              <Radio aria-hidden className="size-3.5" />
              {t('write')}
            </Link>
          )}
          <Button variant="ghost" size="sm" onClick={onBoard} className="max-sm:hidden">
            <Columns3 aria-hidden />
            {t('board')}
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label={t('close')} title={t('close')}>
            <X />
          </Button>
        </div>
      </div>
      {failed ? (
        <div className="flex flex-col items-center gap-3 py-8 text-sm text-muted-foreground">
          {t('failed')}
          <Button variant="outline" size="sm" onClick={() => void load()}>{t('retry')}</Button>
        </div>
      ) : !data ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-40 rounded-xl" />)}
        </div>
      ) : data.files.length ? (
        <ClientGrid
          files={data.files}
          stages={data.stages}
          now={data.now}
          needy={stopped}
          onOpen={onOpen}
          onChanged={() => {
            void load()
            onChanged()
          }}
          side={(f) => {
            const at = stageOf.get(f.id)
            return at ? (
              <span className="flex max-w-40 items-center gap-2 text-xs font-normal">
                <LineEnd still={stopped.has(f.id)} />
                <span className="truncate">{at.name}</span>
              </span>
            ) : null
          }}
        />
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">{t('nobody')}</p>
      )}
    </section>
  )
}
