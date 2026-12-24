'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';

import { StatTile } from '@/components/dashboard/stat-tile';
import { ProcessMap } from '@/components/stream/process-map';
import { StreamLegend } from '@/components/stream/stream-legend';
import { paceOf, type Traveler } from '@/lib/stream';
import { callReach, callStats, type CallFigures } from '@/lib/voice/stats';

const STEPS = ['total', 'answered', 'interested', 'writes'] as const;

/** A set of calls as the process they are: each one falls where it got to. */
export function CallProcess({
  calls,
  onPick,
}: {
  calls: (CallFigures & { id: string; name: string })[];
  onPick: (id: string) => void;
}) {
  const t = useTranslations('Calls');
  const tStream = useTranslations('Stream');
  const [now] = useState(() => Date.now());
  const [lit, setLit] = useState<ReadonlySet<string> | null>(null);
  const s = callStats(calls);
  const people = useMemo<Traveler[]>(
    () =>
      calls.map((c) => ({
        id: c.id,
        name: c.name,
        at: callReach(c),
        // It goes on while something was agreed; the rest ended there.
        moving: c.status === 'started' || !!c.next_step || !!c.accepts_whatsapp,
        pace: paceOf(c.started_at, now),
      })),
    [calls, now],
  );
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-4 sm:max-w-xl">
        <StatTile title={t('total')} value={s.total} />
        <StatTile index={1} title={t('next')} value={s.followUps} info={t('nextFoot')} />
        <StatTile index={2} title={t('minutes')} value={s.minutes} info={t('minutesFoot', { amount: s.costUsd.toFixed(2) })} />
      </div>
      {s.total > 0 && (
        <section className="rise overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
          <ProcessMap
            className="h-32"
            people={people}
            lit={lit}
            onLit={setLit}
            onPick={onPick}
            tell={(id) => calls.find((c) => c.id === id)?.next_step}
            stages={STEPS.map((key, i) => {
              const share = people.filter((p) => p.at >= i).length / people.length;
              return { key, name: t(i ? key : 'made'), share, note: i ? tStream('reached', { percent: Math.round(share * 100) }) : t('noAnswer') };
            })}
          />
          <StreamLegend className="px-4 pt-1 pb-4" moving={t('agreed')} still={t('ended')} />
        </section>
      )}
    </div>
  );
}
