'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { Thinking } from '@/components/ui/thinking';
import { Bot, RotateCcw, Send, Loader2, UserCircle2, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { AGENT_TOOL_ICON } from '@/components/agents/ai-agent-activity';
import { isAgentToolName, type AgentAction } from '@/lib/ai/agent/tools';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  /** assistant-only: the agent signalled a human handoff on this turn. */
  handoff?: boolean;
  /** assistant-only, sales-agent mode: what the agent would have done on
   *  the CRM this turn (the Playground is a dry run). */
  actions?: AgentAction[];
  /** assistant-only, sales-agent mode: the agent chose not to answer. */
  silent?: boolean;
  /** assistant-only, sales-agent mode: no reply could be produced. */
  problem?: string | null;
}

/** Keep only well-formed actions from the route's response. */
function readActions(raw: unknown): AgentAction[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (a): a is { tool: AgentAction['tool']; detail?: unknown } =>
        !!a && typeof a === 'object' && isAgentToolName((a as AgentAction).tool),
    )
    .map((a) => ({
      tool: a.tool,
      detail: typeof a.detail === 'string' ? a.detail : '',
    }));
}

export function AiPlayground({ onGoToSetup }: { onGoToSetup?: () => void }) {
  const t = useTranslations('Agents.playground');
  const tTools = useTranslations('Agents.activity.tools');
  const tActivity = useTranslations('Agents.activity');
  const [turns, setTurns] = useState<Turn[]>([]);
  // The account's own name for its next step, once the agent has
  // answered; null = a demo.
  const [stepLabel, setStepLabel] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [turns, sending]);

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;

    const next: Turn[] = [...turns, { role: 'user', content: text }];
    setTurns(next);
    setInput('');
    setSending(true);
    try {
      const res = await fetch('/api/ai/playground', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Send only role+content — the server ignores anything else.
        body: JSON.stringify({
          messages: next
            // A turn where the agent stayed silent has no text to replay.
            .filter((t) => t.content.trim())
            .map((t) => ({ role: t.role, content: t.content })),
          // Sales-agent mode: everything the agent already "did" in this
          // test chat, so it doesn't save the same lead twice. Ignored by
          // the plain bot.
          actions: turns.flatMap((t) => t.actions ?? []),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === 'ai_not_configured') {
          toast.error(t('notConfigured'));
        } else {
          toast.error(data.error ?? t('noReply'));
        }
        // Roll the unsent user turn back so the transcript stays clean.
        setTurns(turns);
        setInput(text);
        return;
      }
      setStepLabel(
        typeof data.step_label === 'string' && data.step_label.trim()
          ? data.step_label.trim()
          : null,
      );
      setTurns([
        ...next,
        {
          role: 'assistant',
          content:
            typeof data.reply === 'string' && data.reply.trim()
              ? data.reply
              : '',
          handoff: Boolean(data.handoff),
          actions: readActions(data.actions),
          silent: data.silent === true,
          problem: typeof data.problem === 'string' ? data.problem : null,
        },
      ]);
    } catch {
      toast.error(t('unreachable'));
      setTurns(turns);
      setInput(text);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <div className="flex h-[60vh] min-h-[420px] flex-col rounded-xl border border-border bg-card">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-primary" />
          <span className="text-sm font-medium text-foreground">{t('title')}</span>
          <span className="text-xs text-muted-foreground">
            {t('subtitle')}
          </span>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setTurns([])}
          disabled={turns.length === 0 || sending}
          className="text-muted-foreground"
        >
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> {t('reset')}
        </Button>
      </div>

      {/* Transcript */}
      <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto p-4">
        {turns.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center text-center text-sm text-muted-foreground">
            <Bot className="mb-2 h-8 w-8 text-muted-foreground/60" />
            <p>{t('emptyTitle')}</p>
            <p className="mt-1 text-xs">
              {t('emptyDesc')}
            </p>
            {onGoToSetup && (
              <Button
                variant="link"
                size="sm"
                onClick={onGoToSetup}
                className="mt-1 h-auto p-0 text-xs"
              >
                {t('goToSetup')} <ArrowRight className="ml-1 h-3 w-3" />
              </Button>
            )}
          </div>
        )}

        {turns.map((turn, i) => (
          <div
            key={i}
            className={cn(
              'flex gap-2',
              turn.role === 'user' ? 'justify-end' : 'justify-start',
            )}
          >
            {turn.role === 'assistant' && (
              <Bot className="mt-1 h-5 w-5 shrink-0 text-primary" />
            )}
            <div
              className={cn(
                'max-w-[80%] rounded-2xl px-3.5 py-2 text-sm',
                turn.role === 'user'
                  ? 'bubble-own rounded-br-sm bg-primary text-primary-foreground'
                  : 'rounded-bl-sm bg-muted text-foreground',
              )}
            >
              {turn.content && <p className="whitespace-pre-wrap">{turn.content}</p>}
              {turn.role === 'assistant' && turn.silent && (
                <p className="text-xs italic text-muted-foreground">
                  {t('silent')}
                </p>
              )}
              {turn.role === 'assistant' && turn.problem && (
                <p className="text-xs text-destructive">{t('problem')}</p>
              )}
              {turn.role === 'assistant' &&
                turn.actions &&
                turn.actions.length > 0 && (
                  <ul
                    className={cn(
                      'space-y-1 text-xs text-muted-foreground',
                      (turn.content || turn.silent || turn.problem) &&
                        'mt-1.5 border-t border-border/50 pt-1.5',
                    )}
                    aria-label={t('actionsLabel')}
                  >
                    {turn.actions.map((a, j) => {
                      const Icon = AGENT_TOOL_ICON[a.tool];
                      return (
                        <li key={j} className="flex items-start gap-1.5">
                          <Icon className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-primary" />
                          <span>
                            <span className="font-medium text-foreground">
                              {a.tool === 'solicitar_demo' && stepLabel
                                ? tActivity('nextStepRequested', { step: stepLabel })
                                : tTools(a.tool)}
                            </span>
                            {a.detail && <> · {a.detail}</>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              {turn.role === 'assistant' && turn.handoff && (
                <p
                  className={cn(
                    'flex items-center gap-1 text-xs text-amber-500',
                    turn.content && 'mt-1.5 border-t border-border/50 pt-1.5',
                  )}
                >
                  <UserCircle2 className="h-3.5 w-3.5" />
                  {t('handoff')}
                </p>
              )}
            </div>
            {turn.role === 'user' && (
              <UserCircle2 className="mt-1 h-5 w-5 shrink-0 text-muted-foreground" />
            )}
          </div>
        ))}

        {sending && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Bot className="h-5 w-5 text-primary" />
            <Thinking label={t('thinking')} />
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="flex items-end gap-2 border-t border-border p-3">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t('placeholder')}
          rows={1}
          className="flex-1 resize-none rounded-xl border border-border bg-muted px-4 py-2.5 text-sm text-foreground placeholder-muted-foreground outline-none focus:border-primary/50"
        />
        <Button
          size="sm"
          onClick={send}
          disabled={!input.trim() || sending}
          className="h-9 w-9 shrink-0 p-0"
        >
          {sending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
        </Button>
      </div>
    </div>
  );
}
