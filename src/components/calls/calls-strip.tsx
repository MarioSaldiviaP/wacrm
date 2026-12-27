'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';

import { useSettled } from '@/hooks/use-settled';
import { MotionToggle } from '@/components/stream/motion-toggle';
import { ProcessMap } from '@/components/stream/process-map';
import { StreamLegend } from '@/components/stream/stream-legend';
import { paceOf, type Traveler } from '@/lib/stream';
import { callReach, callStats, type CallFigures } from '@/lib/voice/stats';

const STEPS = ['made', 'answered', 'writes'] as const;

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
  const [lit, light] = useState<ReadonlySet<string> | null>(null);
  const setLit = useSettled(light);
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
    <section className="rise rounded-xl bg-card p-3 sm:px-5 sm:py-4">
      <ProcessMap
        className="h-28"
        min="5rem"
        people={people}
        lit={lit}
        onLit={setLit}
        onPick={onPick}
        tell={(id) => calls.find((c) => c.id === id)?.next_step}
        stages={STEPS.map((key, i) => {
          const here = people.filter((p) => p.at >= i).length;
          return { key, name: t(key), here, note: i ? tStream('reached', { percent: Math.round((here / people.length) * 100) }) : undefined };
        })}
      />
      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-(--ink-2)">
        <StreamLegend moving={t('agreed')} still={t('ended')} />
        <span title={t('minutesFoot', { amount: s.costUsd.toFixed(2) })} className="tabular-nums">{t('minutes', { count: s.minutes })}</span>
        <MotionToggle className="ml-auto" />
      </div>
    </section>
  );
}
