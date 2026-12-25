'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleHelp,
  Handshake,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Play,
  Quote,
  Route,
  X,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DemoRecordForm } from '@/components/contacts/demo-record';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import type { TranscriptTurn } from '@/lib/voice/call-event';
import type { DemoRecord } from '@/lib/voice/demo';
import { speakingTurns } from '@/lib/voice/stats';

export interface VoiceCall extends DemoRecord {
  id: string;
  agent_name: string | null;
  direction: 'inbound' | 'outbound';
  status: 'started' | 'done' | 'failed';
  failure_reason: string | null;
  duration_secs: number | null;
  summary: string | null;
  transcript: TranscriptTurn[];
  has_audio: boolean;
  accepts_whatsapp: boolean | null;
  agent_version: string | null;
  cost_usd: number | null;
  case_public: boolean;
  started_at: string;
  /** Who was called when it wasn't a customer. */
  callee: string | null;
}

export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

const failureKey = (reason: string | null) =>
  reason === 'busy' || reason === 'no-answer' ? reason : 'unknown';

const recordOf = (c: VoiceCall): DemoRecord => ({
  scenario: c.scenario,
  objective: c.objective,
  pain: c.pain,
  questions: c.questions,
  agreement: c.agreement,
  next_step: c.next_step,
  answered: c.answered,
  interest: c.interest,
  outcome: c.outcome,
  case_candidate: c.case_candidate,
  case_authorization: c.case_authorization,
});

export const CALL_COLUMNS =
  'id, agent_name, direction, status, failure_reason, duration_secs, summary, transcript, has_audio, accepts_whatsapp, started_at, agent_version, answered, cost_usd, scenario, objective, interest, pain, questions, agreement, next_step, outcome, case_candidate, case_authorization, case_public, callee';

const FACTS = [
  ['pain', Quote],
  ['questions', CircleHelp],
  ['agreement', Handshake],
] as const satisfies readonly (readonly [keyof DemoRecord, LucideIcon])[];

const BARS = { none: 0, low: 1, medium: 2, high: 3 } as const;

/** How interested they sounded, as three bars and a word. */
export function InterestMeter({ interest }: { interest: keyof typeof BARS }) {
  const t = useTranslations('Contacts.demoRecord');
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="flex items-end gap-0.5" aria-hidden>
        {['h-1.5', 'h-2.5', 'h-3.5'].map((height, i) => (
          <span
            key={height}
            className={cn('w-1 rounded-full', height, i < BARS[interest] ? 'bg-primary' : 'bg-border')}
          />
        ))}
      </span>
      <span className="sr-only">{t('fields.interest')}:</span>
      {t(`interests.${interest}`)}
    </span>
  );
}

/** Bars that move while the call is on. */
export function LiveWave() {
  return (
    <span className="voice-wave flex h-3.5 items-center gap-0.5" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className="aurora-live h-full w-0.5 rounded-full" style={{ animationDelay: `${i * 140}ms` }} />
      ))}
    </span>
  );
}

function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group border-t border-border">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}

/** One call: what was agreed, what was said, the recording and its record. */
export function CallCard({
  call,
  header,
  onSaved,
}: {
  call: VoiceCall;
  /** Who it was with, where that isn't already on the page. */
  header?: ReactNode;
  onSaved: () => void;
}) {
  // A sample call shows its scenario; there is no demonstration of ours to record.
  const demo = !!useAuth().account?.demo_world;
  const t = useTranslations('Contacts.detailView.callsTab');
  const tCalls = useTranslations('Calls');
  const tDemo = useTranslations('Contacts.demoRecord');
  const tSheet = useTranslations('Sheet');
  const format = useFormatter();
  const [playing, setPlaying] = useState(false);
  const Icon =
    call.status === 'failed'
      ? PhoneMissed
      : call.direction === 'inbound'
        ? PhoneIncoming
        : PhoneOutgoing;
  const turns = speakingTurns(call.transcript, call.duration_secs);
  const facts = FACTS.filter(([field]) => call[field]);

  return (
    <Card className="@container gap-0 py-0">
      {header && <div className="border-b border-border p-4">{header}</div>}
      <div className="space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
          <span
            className={cn(
              'flex size-7 shrink-0 items-center justify-center rounded-lg',
              call.status === 'failed'
                ? 'bg-status-critical/12 text-status-critical'
                : 'bg-primary-soft text-primary',
            )}
          >
            <Icon className="size-3.5" />
          </span>
          <span>
            {format.dateTime(new Date(call.started_at), { dateStyle: 'medium', timeStyle: 'short' })}
          </span>
          {call.duration_secs !== null && (
            <span className="tabular-nums">{clock(call.duration_secs)}</span>
          )}
          {call.agent_name && <span className="truncate">{call.agent_name}</span>}
          {call.interest && <InterestMeter interest={call.interest} />}
          {call.outcome && <Badge variant="secondary">{tDemo(`outcomes.${call.outcome}`)}</Badge>}
          {call.case_candidate && (
            <Badge variant="outline">{tDemo(call.case_public ? 'casePublic' : 'caseInternal')}</Badge>
          )}
          {!demo && !call.callee && call.transcript.some((turn) => turn.role === 'user') && (
            <Link href={`/calls/${call.id}`} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'ml-auto text-foreground')}>
              <Route className="text-primary" />
              {tSheet('title')}
            </Link>
          )}
        </div>

        {demo && call.scenario && (
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{call.scenario}</span>
            {call.objective && ` · ${call.objective}`}
          </p>
        )}

        {call.status === 'started' && (
          <p className="flex items-center gap-2.5 text-sm">
            <LiveWave />
            {t('inProgress')}
          </p>
        )}
        {call.status === 'failed' && (
          <p className="text-sm">{t(`failure.${failureKey(call.failure_reason)}`)}</p>
        )}

        {call.next_step && (
          <div className="flex items-start gap-3 rounded-lg bg-primary-soft p-3">
            <ArrowRight className="mt-0.5 size-4 shrink-0 text-primary" />
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">{tCalls('nextStep')}</p>
              <p className="text-sm font-medium text-foreground">{call.next_step}</p>
            </div>
          </div>
        )}

        {call.summary && (
          <p className="text-sm leading-relaxed whitespace-pre-wrap text-foreground">{call.summary}</p>
        )}

        {facts.length > 0 && (
          <dl className="grid gap-2 @lg:grid-cols-3">
            {facts.map(([field, FactIcon]) => (
              <div key={field} className="rounded-lg bg-card-2 p-3 ring-1 ring-foreground/5">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <FactIcon className="size-3.5 shrink-0" />
                  {tDemo(`fields.${field}`)}
                </dt>
                <dd className="mt-1.5 text-sm break-words text-foreground">{call[field]}</dd>
              </div>
            ))}
          </dl>
        )}

        {turns.length > 0 && (
          <div>
            <div className="flex h-6 items-stretch gap-px overflow-hidden rounded-md" aria-hidden>
              {turns.map((turn, i) => (
                <span
                  key={i}
                  title={`${clock(turn.at)} · ${turn.text}`}
                  style={{ flexGrow: turn.seconds, animationDelay: `${i * 35}ms` }}
                  className={cn(
                    'call-turn min-w-1 basis-0 transition-opacity hover:opacity-70',
                    turn.role === 'user' ? 'bg-primary' : 'bg-muted-foreground/30',
                  )}
                />
              ))}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
              <span className="flex items-center gap-3">
                <span className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-primary" aria-hidden />
                  {t('customer')}
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-muted-foreground/30" aria-hidden />
                  {t('agent')}
                </span>
              </span>
              {!!call.duration_secs && <span className="tabular-nums">{clock(call.duration_secs)}</span>}
            </div>
          </div>
        )}

        {(call.accepts_whatsapp !== null || call.has_audio) && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            {call.accepts_whatsapp !== null && (
              <p className="flex items-center gap-1.5 text-sm">
                {call.accepts_whatsapp ? (
                  <Check className="size-4 text-primary" />
                ) : (
                  <X className="size-4 text-status-critical" />
                )}
                {t(call.accepts_whatsapp ? 'acceptsYes' : 'acceptsNo')}
              </p>
            )}
            {call.has_audio &&
              (playing ? (
                <audio
                  src={`/api/voice/calls/${call.id}/audio`}
                  controls
                  autoPlay
                  className="w-full"
                  onError={() => {
                    setPlaying(false);
                    toast.error(t('audioFailed'));
                  }}
                />
              ) : (
                <Button size="sm" variant="outline" onClick={() => setPlaying(true)}>
                  <Play className="size-3.5" />
                  {t('listen')}
                </Button>
              ))}
          </div>
        )}
      </div>

      {call.transcript.length > 0 && (
        <Fold title={t('transcript')}>
          <ol className="space-y-2">
            {call.transcript.map((turn, i) => {
              const theirs = turn.role === 'user';
              return (
                <li
                  key={i}
                  className={cn(
                    'w-fit max-w-[85%] rounded-lg px-3 py-2 text-sm',
                    theirs ? 'bg-primary-soft' : 'ml-auto bg-muted',
                  )}
                >
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {clock(turn.at)} · {t(theirs ? 'customer' : 'agent')}
                  </span>
                  <p className="text-foreground">{turn.text}</p>
                </li>
              );
            })}
          </ol>
        </Fold>
      )}

      {!demo && (
      <Fold title={tDemo('title')}>
        {(call.cost_usd !== null || call.agent_version) && (
          <p className="mb-2 text-xs break-all text-muted-foreground">
            {call.cost_usd !== null &&
              tDemo('cost', { amount: Number(call.cost_usd).toFixed(2) })}
            {call.cost_usd !== null && call.agent_version && ' · '}
            {call.agent_version && tDemo('version', { id: call.agent_version })}
          </p>
        )}
        <DemoRecordForm
          key={JSON.stringify(recordOf(call))}
          callId={call.id}
          record={recordOf(call)}
          onSaved={onSaved}
        />
      </Fold>
      )}
    </Card>
  );
}
