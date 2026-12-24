'use client';

import type { ComponentProps } from 'react';
import { useTranslations } from 'next-intl';
import { Clock, ListTodo, Phone } from 'lucide-react';

import { Sparkline } from '@/components/dashboard/sparkline';
import { StatTile } from '@/components/dashboard/stat-tile';
import { OrbitRings } from '@/components/ui/orbit-rings';
import { cn } from '@/lib/utils';
import { callStats, callsPerDay, type CallFigures } from '@/lib/voice/stats';

/** The figures of a set of calls, over the last `days`. */
export function CallFiguresGrid({
  calls,
  days = 14,
  flat = false,
}: {
  calls: CallFigures[];
  days?: number;
  /** Already inside a card. */
  flat?: boolean;
}) {
  const t = useTranslations('Calls');
  const s = callStats(calls);
  const tiles: ({ key: string } & ComponentProps<typeof StatTile>)[] = [
    { key: 'total', icon: Phone, title: t('total'), value: s.total, chart: <Sparkline values={callsPerDay(calls, Math.max(days, 2))} /> },
    { key: 'next', icon: ListTodo, title: t('next'), value: s.followUps, foot: t('nextFoot'), warn: s.followUps > 0 },
    { key: 'minutes', icon: Clock, title: t('minutes'), value: s.minutes, foot: t('minutesFoot', { amount: s.costUsd.toFixed(2) }) },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <div className={cn('rise col-span-2 flex items-center rounded-xl p-4 ring-1 ring-foreground/10 [&>*]:w-full', flat ? 'bg-card-2' : 'bg-card')}>
        <OrbitRings
          rings={[
            { key: 'answered', label: t('answered'), value: s.answered, total: s.ended },
            { key: 'interested', label: t('interested'), value: s.interested, total: s.ended },
            { key: 'writes', label: t('writes'), value: s.writes, total: s.ended },
          ]}
        />
      </div>
      {tiles.map(({ key, ...tile }, i) => (
        <StatTile key={key} index={i + 1} flat={flat} {...tile} />
      ))}
    </div>
  );
}
