'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { MessageSquare, Phone, PhoneOff, Search } from 'lucide-react';

import {
  CALL_COLUMNS,
  CallCard,
  clock,
  InterestMeter,
  LiveWave,
  type VoiceCall,
} from '@/components/calls/call-card';
import { CallFiguresGrid } from '@/components/calls/calls-strip';
import { CallLauncher } from '@/components/contacts/call-launcher';
import { EmptyState } from '@/components/dashboard/empty-state';
import { initialsOf } from '@/components/dashboard/initials';
import { Skeleton } from '@/components/dashboard/skeleton';
import { Avatar, AvatarBadge, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useCan } from '@/hooks/use-can';
import { useDemoView } from '@/hooks/use-demo-mode';
import { useVoiceConfig } from '@/hooks/use-voice-config';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { demoCalls } from '@/lib/voice/demo-calls';
import { needsFollowUp } from '@/lib/voice/stats';

type Row = VoiceCall & {
  phone: string | null;
  contact: {
    name: string | null;
    company: string | null;
    conversations: { id: string }[] | null;
  } | null;
};

const FILTERS = ['all', 'pending', 'failed'] as const;
type Filter = (typeof FILTERS)[number];

const matches = (filter: Filter, c: Row) =>
  filter === 'all' || (filter === 'pending' ? needsFollowUp(c) : c.answered === false);

export default function CallsPage() {
  return (
    <Suspense fallback={null}>
      <Calls />
    </Suspense>
  );
}

function Calls() {
  const t = useTranslations('Calls');
  const format = useFormatter();
  const asked = useSearchParams().get('id');
  const { config } = useVoiceConfig();
  const isAdmin = useCan('edit-settings');
  const [real, setCalls] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string | null>(asked);
  const [launching, setLaunching] = useState(false);
  const demo = useDemoView()[0] !== 'real';
  // Demo mode: sample calls; nothing is saved and no call goes out.
  const [sample] = useState(() => demoCalls());

  const load = useCallback(async () => {
    // ponytail: the latest 200; page it when an account outgrows that.
    const { data, error } = await createClient()
      .from('voice_calls')
      .select(`${CALL_COLUMNS}, phone, contact:contacts(name, company, conversations(id))`)
      .order('started_at', { ascending: false })
      .limit(200);
    setFailed(!!error);
    if (!error) setCalls((data ?? []) as unknown as Row[]);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const calls: Row[] | null = demo ? sample : real;
  const live = !demo && !!calls?.some((c) => c.status === 'started');
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(timer);
  }, [live, load]);

  if (!calls) {
    return failed ? (
      <EmptyState icon={PhoneOff} title={t('loadFailed')} />
    ) : (
      <div className="space-y-4">
        <Skeleton className="h-14 w-72" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-32 rounded-xl" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <Skeleton className="h-96 rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      </div>
    );
  }

  const words = search.trim().toLowerCase();
  const shown = calls.filter(
    (c) =>
      matches(filter, c) &&
      `${c.contact?.name ?? ''} ${c.contact?.company ?? ''} ${c.phone ?? ''}`
        .toLowerCase()
        .includes(words),
  );
  const current =
    shown.find((c) => c.id === (picked ?? (demo ? 'demo-1' : null))) ?? shown[0];
  const chat = current?.contact?.conversations?.[0]?.id;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground">
            {t('title')}
            {demo ? (
              <Badge>{t('demo')}</Badge>
            ) : (
              config?.sample && <Badge variant="secondary">{t('sample')}</Badge>
            )}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t(demo ? 'demoSubtitle' : 'subtitle')}</p>
          {!demo && config && !config.outbound_enabled && (
            <p className="mt-1 text-sm text-muted-foreground">{t('off')}</p>
          )}
        </div>
        {!demo && isAdmin && config?.outbound_enabled && (
          <Button onClick={() => setLaunching(true)}>
            <Phone className="size-4" />
            {t('new')}
          </Button>
        )}
      </div>

      <CallFiguresGrid calls={calls} />

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Card className="gap-3 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              value={search}
              placeholder={t('search')}
              aria-label={t('search')}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="flex rounded-lg bg-muted p-0.5">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={cn(
                  'flex-1 rounded-md px-1 py-1.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  filter === f
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t(`filters.${f}`)}{' '}
                <span className="tabular-nums opacity-70">
                  {calls.filter((c) => matches(f, c)).length}
                </span>
              </button>
            ))}
          </div>
          {shown.length === 0 && (
            <EmptyState icon={Phone} title={t(calls.length ? 'empty' : 'none')} />
          )}
          <ul className="space-y-1">
            {shown.map((c, i) => (
              <li key={c.id} className="rise" style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}>
                <button
                  type="button"
                  aria-current={c.id === current?.id}
                  onClick={() => setPicked(c.id)}
                  className={cn(
                    'grid w-full grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-lg px-3 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    c.id === current?.id
                      ? 'bg-primary-soft ring-1 ring-primary/30'
                      : 'hover:bg-muted/50',
                  )}
                >
                  <Avatar className="mt-0.5 size-9">
                    <AvatarFallback className="text-xs">{initialsOf(c.contact?.name)}</AvatarFallback>
                    {(c.status === 'started' || c.answered === false) && (
                      <AvatarBadge
                        className={c.status === 'started' ? 'animate-pulse' : 'bg-status-critical'}
                      />
                    )}
                  </Avatar>
                  <span className="min-w-0">
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="truncate font-medium">
                      {c.contact?.name || c.phone || t('unknown')}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {format.dateTime(new Date(c.started_at), {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </span>
                  {c.contact?.company && (
                    <span className="block truncate text-xs text-muted-foreground">{c.contact.company}</span>
                  )}
                  <span className="mt-1.5 flex items-center justify-between gap-3 text-xs">
                    <span className="truncate text-foreground/90">
                      {c.status === 'started'
                        ? t('inProgress')
                        : c.answered === false
                          ? t('noAnswer')
                          : (c.next_step ?? c.summary)}
                    </span>
                    <span className="flex shrink-0 items-center gap-2.5 text-muted-foreground tabular-nums">
                      {c.status === 'started' && <LiveWave />}
                      {c.interest && <InterestMeter interest={c.interest} />}
                      {!!c.duration_secs && clock(c.duration_secs)}
                    </span>
                  </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        {current ? (
          <div className="rise lg:sticky lg:top-0" key={current.id}>
            <CallCard
              call={current}
              onSaved={load}
              demo={demo}
              header={
                <div className="flex flex-wrap items-center gap-3">
                  <Avatar size="lg">
                    <AvatarFallback>{initialsOf(current.contact?.name)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-base font-semibold">
                      {current.contact?.name || current.phone || t('unknown')}
                    </h2>
                    <p className="truncate text-xs text-muted-foreground">
                      {[current.contact?.company, current.phone].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  {chat && (
                    <Link
                      href={`/inbox?c=${chat}`}
                      className={buttonVariants({ variant: 'outline', size: 'sm' })}
                    >
                      <MessageSquare className="size-3.5" />
                      {t('openChat')}
                    </Link>
                  )}
                </div>
              }
            />
          </div>
        ) : (
          calls.length > 0 && <EmptyState icon={Phone} title={t('pick')} />
        )}
      </div>

      {launching && (
        <CallLauncher
          onClose={() => setLaunching(false)}
          onStarted={() => {
            setLaunching(false);
            setFilter('all');
            setSearch('');
            setPicked(null);
            void load();
          }}
        />
      )}
    </div>
  );
}
