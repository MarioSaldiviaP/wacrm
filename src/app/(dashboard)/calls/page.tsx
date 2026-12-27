'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState, useRef } from 'react';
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
import { CallProcess } from '@/components/calls/calls-strip';
import { CallLauncher } from '@/components/contacts/call-launcher';
import { EmptyState } from '@/components/dashboard/empty-state';
import { initialsOf } from '@/components/dashboard/initials';
import { Skeleton } from '@/components/dashboard/skeleton';
import { Avatar, AvatarBadge, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { useVoiceConfig } from '@/hooks/use-voice-config';
import { useInAddress, useSearchText } from '@/hooks/use-in-address';
import { address } from '@/lib/address';
import { matches as says } from '@/lib/command/match';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { needsFollowUp } from '@/lib/voice/stats';
import { Title } from '@/components/layout/title';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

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

const nameOf = (c: Row) => c.contact?.name || c.callee || c.phone;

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
  // The call that is open is in the address: a reload finds it.
  const picked = useSearchParams().get('id');
  const card = useRef<HTMLDivElement>(null);
  const { account } = useAuth();
  const { config } = useVoiceConfig();
  const isAdmin = useCan('edit-settings');
  const [calls, setCalls] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useInAddress('show');
  const filter: Filter = FILTERS.find((f) => f === asked) ?? 'all';
  const setFilter = (next: Filter) => setAsked(next === 'all' ? null : next);
  const [search, setSearch] = useSearchText();
  const [launching, setLaunching] = useState(false);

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

  const live = !!calls?.some((c) => c.status === 'started');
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

  const shown = calls.filter(
    (c) => matches(filter, c) && says(search, `${c.contact?.name ?? ''} ${c.callee ?? ''} ${c.contact?.company ?? ''} ${c.phone ?? ''}`),
  );
  const current =
    shown.find((c) => c.id === picked) ?? shown.find(needsFollowUp) ?? shown[0];
  const chat = current?.contact?.conversations?.[0]?.id;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <Title>{t('title')}</Title>
            {config?.sample && <Badge variant="secondary">{t('sample')}</Badge>}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
          {config && !config.outbound_enabled && !account?.demo_world && (
            <p className="mt-1 text-sm text-muted-foreground">{t('off')}</p>
          )}
        </div>
        {isAdmin && config?.outbound_enabled && (
          <Button onClick={() => setLaunching(true)}>
            <Phone className="size-4" />
            {t('new')}
          </Button>
        )}
      </div>

      {calls.length === 0 ? (
        <EmptyState icon={Phone} title={t('none')} className="min-h-[50dvh]" />
      ) : (
        <>
      <CallProcess
        calls={calls.map((c) => ({ ...c, name: nameOf(c) || t('unknown') }))}
        onPick={(id) => {
          setFilter('all');
          setSearch('');
          address({ id });
        }}
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <section className="flex min-w-0 flex-col gap-3 rounded-xl bg-card p-3">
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
          <Tabs value={filter} onValueChange={(f) => setFilter(f as typeof filter)}>
            <TabsList className="w-full">
              {FILTERS.map((f) => (
                <TabsTrigger key={f} value={f} className="px-1">
                  {t(`filters.${f}`)} {calls.filter((c) => matches(f, c)).length}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {shown.length === 0 && (
            <EmptyState icon={Phone} title={t('empty')} />
          )}
          <ul className="space-y-1">
            {shown.map((c, i) => (
              <li key={c.id} className="rise" style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}>
                <button
                  type="button"
                  aria-current={c.id === current?.id}
                  data-here={c.id === current?.id ? '' : undefined}
                  onClick={() => {
                    address({ id: c.id });
                    // On a phone it opens under the list: take whoever asked there.
                    if (window.matchMedia('(width < 64rem)').matches) window.setTimeout(() => card.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
                  }}
                  className={cn(
                    'grid w-full grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-[13px] px-3 py-2.5 text-left transition-colors hover:bg-(--fill-2) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    c.id === current?.id && 'bg-(--fill)',
                  )}
                >
                  <Avatar className="mt-0.5 size-9">
                    <AvatarFallback className="text-xs">{initialsOf(c.contact?.name ?? c.callee)}</AvatarFallback>
                    {(c.status === 'started' || c.answered === false) && (
                      <AvatarBadge
                        className={c.status === 'started' ? 'animate-pulse' : 'bg-status-critical'}
                      />
                    )}
                  </Avatar>
                  <span className="min-w-0">
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="truncate font-medium">
                      {nameOf(c) || t('unknown')}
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
                    <span className="line-clamp-3 text-foreground/90">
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
        </section>

        {current ? (
          <div ref={card} className="rise scroll-mt-4 lg:sticky lg:top-0" key={current.id}>
            <CallCard
              call={current}
              onSaved={load}
              header={
                <div className="flex flex-wrap items-center gap-3">
                  <Avatar size="lg">
                    <AvatarFallback>{initialsOf(current.contact?.name ?? current.callee)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-base font-semibold">
                      {nameOf(current) || t('unknown')}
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
          <EmptyState icon={Phone} title={t('pick')} />
        )}
      </div>
        </>
      )}

      {launching && (
        <CallLauncher
          onClose={() => setLaunching(false)}
          onStarted={() => {
            setLaunching(false);
            setFilter('all');
            setSearch('');
            address({ id: null });
            void load();
          }}
        />
      )}
    </div>
  );
}
