'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Columns3, X } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { ClientGrid } from '@/components/clients/client-grid'
import { Skeleton } from '@/components/dashboard/skeleton'
import { Button } from '@/components/ui/button'
import { loadFiles, loadStages, type ClientFile, type Stage } from '@/lib/clients/file'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

/** Who is behind one stage of the pipeline's funnel. Those still in it come first. */
export function StagePeople({
  stage,
  stageOf,
  onBoard,
  onClose,
  onChanged,
}: {
  stage: { id: string; name: string; people: string[] }
  /** Which stage a contact's deal sits in now. */
  stageOf: Map<string, { id: string; name: string }>
  onBoard: () => void
  onClose: () => void
  onChanged: () => void
}) {
  const t = useTranslations('Pipelines.people')
  const [data, setData] = useState<{ files: ClientFile[]; stages: Stage[]; now: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLElement>(null)
  const ids = stage.people.join(',')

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
  useEffect(() => {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [stage.id])

  const still = stage.people.filter((id) => stageOf.get(id)?.id === stage.id).length
  return (
    <section ref={ref} aria-label={stage.name} className="rise scroll-mt-4 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">{stage.name}</h2>
          <p className="text-xs text-muted-foreground">{t('summary', { reached: stage.people.length, still })}</p>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={onBoard}>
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
          onChanged={() => {
            void load()
            onChanged()
          }}
          side={(f) => {
            const at = stageOf.get(f.id)
            return at ? (
              <span className={cn('max-w-40 truncate rounded-full px-2 py-0.5 text-xs font-medium', at.id === stage.id ? 'bg-primary-soft text-primary' : 'bg-muted text-muted-foreground')}>
                {at.name}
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
