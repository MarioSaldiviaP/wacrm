'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { formatDistanceToNow } from 'date-fns';
import { getDateLocale } from '@/i18n/date-locale';
import {
  Activity,
  BadgeCheck,
  BellRing,
  CalendarClock,
  CircleHelp,
  Gauge,
  MessageSquare,
  RefreshCw,
  UserX,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import { Skeleton } from '@/components/dashboard/skeleton';
import { AGENT_TOOL_NAMES, type AgentToolName } from '@/lib/ai/agent/tools';

interface ActionRow {
  id: string;
  tool: AgentToolName;
  detail: string | null;
  created_at: string;
  conversation_id: string | null;
  contact: {
    name: string | null;
    phone: string | null;
    company: string | null;
  } | null;
}

interface ActionsResponse {
  actions: ActionRow[];
  counts: Partial<Record<AgentToolName, number>>;
  window_days: number;
  /** The account's own name for its next step; null = a demo. */
  step_label?: string | null;
}

export const AGENT_TOOL_ICON: Record<AgentToolName, LucideIcon> = {
  solicitar_demo: CalendarClock,
  pasar_a_humano: BellRing,
  marcar_sin_respuesta: CircleHelp,
  guardar_lead: BadgeCheck,
  calificar: Gauge,
  registrar_baja: UserX,
};

// The order the team works the list in: what needs a person first.
const FILTER_ORDER: AgentToolName[] = [
  'solicitar_demo',
  'pasar_a_humano',
  'marcar_sin_respuesta',
  'guardar_lead',
  'calificar',
  'registrar_baja',
];

/**
 * What the sales agent did, newest first: demos to confirm, people who
 * asked for a human, questions it could not answer. The team's to-do
 * list, one click from each conversation.
 */
export function AiAgentActivity() {
  const t = useTranslations('Agents.activity');
  const dateLocale = getDateLocale(useLocale());
  const { accountId } = useAuth();
  const [filter, setFilter] = useState<AgentToolName | null>(null);
  const [data, setData] = useState<ActionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  // Latest request wins — a slow response for a filter the user already
  // left must not overwrite the list they're looking at.
  const requestRef = useRef(0);

  const load = useCallback(
    async (tool: AgentToolName | null) => {
      const request = ++requestRef.current;
      setLoading(true);
      try {
        const res = await fetch(
          `/api/ai/agent/actions${tool ? `?tool=${tool}` : ''}`,
        );
        const json = await res.json().catch(() => ({}));
        if (request !== requestRef.current) return;
        if (!res.ok) {
          toast.error(json?.error ?? t('loadFailed'));
          return;
        }
        setData(json as ActionsResponse);
      } catch {
        if (request === requestRef.current) toast.error(t('loadFailed'));
      } finally {
        if (request === requestRef.current) setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    if (!accountId) return;
    void load(filter);
  }, [accountId, filter, load]);

  const stepLabel = data?.step_label?.trim() || null;
  const toolLabel = (tool: AgentToolName) =>
    tool === 'solicitar_demo' && stepLabel
      ? t('nextStepRequested', { step: stepLabel })
      : t(`tools.${tool}`);

  const counts = data?.counts ?? {};
  const total = AGENT_TOOL_NAMES.reduce((sum, k) => sum + (counts[k] ?? 0), 0);
  const actions = data?.actions ?? [];

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity className="h-4 w-4 text-primary" /> {t('title')}
            </CardTitle>
            <CardDescription>{t('description')}</CardDescription>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void load(filter)}
            disabled={loading}
            className="flex-shrink-0 text-muted-foreground"
          >
            <RefreshCw
              className={cn('mr-1.5 h-3.5 w-3.5', loading && 'animate-spin')}
            />
            {t('refresh')}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <FilterChip
            active={filter === null}
            onClick={() => setFilter(null)}
            label={t('all')}
            count={data ? total : null}
          />
          {FILTER_ORDER.map((tool) => (
            <FilterChip
              key={tool}
              active={filter === tool}
              onClick={() => setFilter(tool)}
              label={toolLabel(tool)}
              count={data ? (counts[tool] ?? 0) : null}
              icon={AGENT_TOOL_ICON[tool]}
            />
          ))}
        </div>
        {data && (
          <p className="text-xs text-muted-foreground">
            {t('countsWindow', { days: data.window_days })}
          </p>
        )}

        {loading && !data ? (
          <Skeleton className="h-[220px] w-full" />
        ) : actions.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-sm text-muted-foreground">
            <Activity className="h-8 w-8 opacity-40" />
            <p>{filter ? t('emptyFiltered') : t('empty')}</p>
            {!filter && <p className="text-xs">{t('emptyHint')}</p>}
          </div>
        ) : (
          <ul>
            {actions.map((a, i) => {
              const Icon = AGENT_TOOL_ICON[a.tool] ?? Activity;
              const who =
                a.contact?.name?.trim() ||
                a.contact?.phone?.trim() ||
                t('unknownContact');
              return (
                <li
                  key={a.id}
                  style={{ animationDelay: `${Math.min(i, 12) * 40}ms` }}
                  className="rise relative flex items-start gap-3 pb-4 text-sm before:absolute before:top-8 before:bottom-0 before:left-[13px] before:w-0.5 before:rounded-full before:bg-border last:pb-0 last:before:hidden"
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                    <Icon className="size-3.5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1 pt-1">
                    <p className="text-foreground">
                      <span className="font-medium">
                        {toolLabel(a.tool)}
                      </span>
                      <span className="text-muted-foreground"> · {who}</span>
                      {a.contact?.company?.trim() && (
                        <span className="text-muted-foreground">
                          {' '}
                          ({a.contact.company.trim()})
                        </span>
                      )}
                    </p>
                    {a.detail && (
                      <p className="mt-0.5 break-words text-muted-foreground">
                        {a.detail}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-shrink-0 flex-col items-end gap-1">
                    <time
                      dateTime={a.created_at}
                      className="whitespace-nowrap text-xs text-muted-foreground"
                    >
                      {formatDistanceToNow(new Date(a.created_at), {
                        addSuffix: true,
                        locale: dateLocale,
                      })}
                    </time>
                    {a.conversation_id && (
                      <Link
                        href={`/inbox?c=${a.conversation_id}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        <MessageSquare className="h-3 w-3" />
                        {t('openChat')}
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function FilterChip({
  active,
  onClick,
  label,
  count,
  icon: Icon,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number | null;
  icon?: LucideIcon;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
        active
          ? 'border-primary bg-primary/10 text-foreground'
          : 'border-border bg-card text-muted-foreground hover:bg-muted',
      )}
    >
      {Icon && <Icon className="h-3.5 w-3.5" />}
      {label}
      {count !== null && (
        <span
          className={cn(
            'rounded-full px-1.5 tabular-nums',
            active ? 'bg-primary/20' : 'bg-muted',
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}
