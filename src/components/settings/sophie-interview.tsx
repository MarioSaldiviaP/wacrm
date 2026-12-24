'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, RotateCcw, SendHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  INTERVIEW_LIMITS,
  interviewNotes,
  type InterviewDraft,
  type InterviewMessage,
  type InterviewTurn,
} from '@/lib/ai/setup/interview-shared';
import { cn } from '@/lib/utils';

const EMPTY: InterviewDraft = { business: '', questions: [], stages: [], rules: [] };

/**
 * The owner tells Sophie how they sell; what she understood builds up
 * next to the conversation. `onBuild` gets it all as notes.
 */
export function SophieInterview({
  disabled,
  onBuild,
}: {
  disabled: boolean;
  onBuild: (notes: string) => void;
}) {
  const t = useTranslations('Settings.aiSetup.sophie');
  const [messages, setMessages] = useState<InterviewMessage[]>(() => [
    { role: 'sophie', text: t('opening') },
  ]);
  const [draft, setDraft] = useState(EMPTY);
  const [answer, setAnswer] = useState('');
  const [thinking, setThinking] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const thread = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [messages, thinking]);

  const send = async () => {
    const text = answer.trim();
    if (!text || thinking || ready || disabled) return;
    const said: InterviewMessage[] = [...messages, { role: 'owner', text }];
    setError('');
    setAnswer('');
    setMessages(said);
    setThinking(true);
    const turn = await fetch('/api/ai/setup/interview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: said }),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as InterviewTurn & { error?: string };
        return res.ok ? data : { error: data.error || t('failed') };
      })
      .catch(() => ({ error: t('failed') }));
    setThinking(false);
    if (!('message' in turn)) {
      // Nothing is lost: the answer goes back to the box to send again.
      setMessages(messages);
      setAnswer((typed) => [text, typed].filter(Boolean).join(' ').slice(0, INTERVIEW_LIMITS.answerChars));
      setError(turn.error);
      return;
    }
    setMessages([...said, { role: 'sophie', text: turn.message }]);
    // A turn that says less than the last one doesn't erase what was understood.
    setDraft((prev) => ({
      business: turn.draft.business || prev.business,
      questions: turn.draft.questions.length ? turn.draft.questions : prev.questions,
      stages: turn.draft.stages.length ? turn.draft.stages : prev.stages,
      rules: turn.draft.rules.length ? turn.draft.rules : prev.rules,
    }));
    setReady(turn.ready);
    if (!turn.ready) requestAnimationFrame(() => box.current?.focus());
  };

  const again = () => {
    setMessages([{ role: 'sophie', text: t('opening') }]);
    setDraft(EMPTY);
    setReady(false);
    setError('');
  };

  const parts = [
    { key: 'questions', items: draft.questions },
    { key: 'stages', items: draft.stages },
    { key: 'rules', items: draft.rules },
  ] as const;

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="flex min-w-0 flex-col rounded-md border border-border">
        <div
          ref={thread}
          role="log"
          aria-label={t('conversation')}
          className="flex max-h-80 min-h-48 flex-col gap-2 overflow-y-auto p-3"
        >
          {messages.map((m, i) => (
            <p
              key={i}
              className={cn(
                'max-w-[85%] whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm',
                m.role === 'sophie'
                  ? 'self-start bg-muted text-foreground'
                  : 'self-end bg-primary/15 text-foreground',
              )}
            >
              <span className="sr-only">{t(m.role === 'sophie' ? 'sophieSays' : 'youSay')} </span>
              {m.text}
            </p>
          ))}
          {thinking && (
            <p className="flex items-center gap-2 self-start px-1 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t('thinking')}
            </p>
          )}
        </div>
        <div className="border-t border-border p-3">
          {ready ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => onBuild(interviewNotes(messages, draft))} disabled={disabled}>
                {t('build')}
              </Button>
              <Button variant="ghost" onClick={again} disabled={disabled}>
                <RotateCcw className="mr-2 h-4 w-4" /> {t('again')}
              </Button>
            </div>
          ) : (
            <div className="flex items-end gap-2">
              <Textarea
                ref={box}
                rows={2}
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }}
                aria-label={t('answerLabel')}
                placeholder={t('answerPlaceholder')}
                maxLength={INTERVIEW_LIMITS.answerChars}
                disabled={disabled}
                className="min-h-0"
              />
              <Button
                size="icon"
                aria-label={t('send')}
                onClick={() => void send()}
                disabled={disabled || thinking || !answer.trim()}
              >
                <SendHorizontal className="h-4 w-4" />
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      </div>

      <div className="min-w-0 rounded-md border border-border p-3" aria-live="polite">
        <p className="text-sm font-medium text-foreground">{t('draftTitle')}</p>
        <p className="mt-0.5 break-words text-sm text-muted-foreground">
          {draft.business || t('draftEmpty')}
        </p>
        {parts.map(({ key, items }) =>
          items.length === 0 ? null : (
            <div key={key} className="mt-3">
              <p className="text-xs font-medium text-muted-foreground">{t(key)}</p>
              <SetupList items={items} ordered={key === 'stages'} />
            </div>
          ),
        )}
      </div>
    </div>
  );
}

/** Short lines; numbered when their order is what matters. */
export function SetupList({ items, ordered = false }: { items: string[]; ordered?: boolean }) {
  const List = ordered ? 'ol' : 'ul';
  return (
    <List
      className={cn(
        'mt-1 space-y-0.5 pl-5 text-sm text-foreground',
        ordered ? 'list-decimal' : 'list-disc',
      )}
    >
      {items.map((item) => (
        <li key={item} className="break-words">
          {item}
        </li>
      ))}
    </List>
  );
}
