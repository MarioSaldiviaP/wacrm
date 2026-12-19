'use client';

import Link from 'next/link';
import { useEffect, useState, type ComponentProps } from 'react';
import { useTranslations } from 'next-intl';
import { Clock, ListTodo, Phone } from 'lucide-react';

import { Sparkline } from '@/components/dashboard/sparkline';
import { StatTile } from '@/components/dashboard/stat-tile';
import { buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { OrbitRings } from '@/components/ui/orbit-rings';
import { useVoiceConfig } from '@/hooks/use-voice-config';
import { createClient } from '@/lib/supabase/client';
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

/** The dashboard's calls row. Hidden until the account has voice. */
export function CallsStrip({ days }: { days: number }) {
  const t = useTranslations('Calls');
  const { config } = useVoiceConfig();
  const [calls, setCalls] = useState<CallFigures[] | null>(null);

  useEffect(() => {
    if (!config?.configured) return;
    // Same calendar days as the rest of the overview.
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    since.setDate(since.getDate() - (days - 1));
    void createClient()
      .from('voice_calls')
      .select('status, answered, interest, next_step, outcome, duration_secs, cost_usd, started_at, accepts_whatsapp')
      .gte('started_at', since.toISOString())
      .then(({ data }) => setCalls(data as CallFigures[] | null));
  }, [config?.configured, days]);

  if (!calls) return null;
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-medium">{t('title')}</h2>
        <Link href="/calls" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
          {t('openAll')}
        </Link>
      </div>
      <CallFiguresGrid calls={calls} days={days} flat />
    </Card>
  );
}
