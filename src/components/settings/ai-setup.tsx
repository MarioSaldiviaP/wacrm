'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  ExternalLink,
  Loader2,
  RotateCcw,
  Undo2,
  Wand2,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';
import {
  SETUP_DOC_PREFIX,
  SETUP_LIMITS,
  type BusinessProfile,
  type SetupRunView,
} from '@/lib/ai/setup/types';
import type { AgentSalesProfile } from '@/lib/ai/agent/profile';
import { SetupList, SophieInterview } from './sophie-interview';

type Blocker = 'not_configured' | 'not_anthropic' | 'key_unreadable' | null;
type Step = 'read' | 'profile' | 'script';
type Busy = Step | 'apply' | 'undo' | 'discard' | null;

interface AiSetupCardProps {
  accountId: string | null;
  /** Bumped by the form below whenever the AI config is saved or
   *  removed, so the "save a key first" notice re-checks itself. */
  configVersion: number;
  /** The agent's script or the knowledge base changed. */
  onChanged: () => void;
}

interface ApiResult {
  run?: SetupRunView;
  error?: string;
  warning?: string;
}

async function call(path: string, method: 'POST' | 'DELETE', body?: unknown): Promise<ApiResult> {
  try {
    const res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json().catch(() => ({}))) as ApiResult;
    if (!res.ok) return { error: data.error ?? '' };
    return data;
  } catch {
    return { error: '' };
  }
}

export function AiSetupCard({ accountId, configVersion, onChanged }: AiSetupCardProps) {
  const t = useTranslations('Settings.aiSetup');
  const locale = useLocale();
  const number = new Intl.NumberFormat(locale);

  const [loading, setLoading] = useState(true);
  const [blocker, setBlocker] = useState<Blocker>(null);
  const [run, setRun] = useState<SetupRunView | null>(null);
  const [url, setUrl] = useState('');
  const [extra, setExtra] = useState('');
  const [showExtra, setShowExtra] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [stepError, setStepError] = useState<{ step: Step; message: string } | null>(null);
  const [scriptDraft, setScriptDraft] = useState('');
  const [applyScript, setApplyScript] = useState(true);
  const [applyDocs, setApplyDocs] = useState(true);
  const [applyStages, setApplyStages] = useState(true);
  const [mode, setMode] = useState<'talk' | 'site'>('talk');
  // What the last run started from, so a retry reads the same thing.
  const material = useRef({ url: '', text: '' });
  const [showProposal, setShowProposal] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  // Which run the script box was last filled from: a fresh proposal
  // replaces the draft, a re-render of the same one must not.
  const draftOf = useRef<string | null>(null);

  const adopt = useCallback((next: SetupRunView | null) => {
    setRun(next);
    if (next && next.script !== null && draftOf.current !== `${next.id}:${next.status}`) {
      draftOf.current = `${next.id}:${next.status}`;
      setScriptDraft(next.script);
    }
    if (next?.sourceUrl) setUrl((prev) => prev || next.sourceUrl || '');
  }, []);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void fetch('/api/ai/setup', { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          toast.error(data.error ?? t('loadFailed'));
          return;
        }
        setBlocker((data.blocker as Blocker) ?? null);
        adopt((data.run as SetupRunView | null) ?? null);
      })
      .catch(() => {
        if (!cancelled) toast.error(t('loadFailed'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // `t` is stable per locale; listing it would refetch on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, configVersion, adopt]);

  /** Carry a run from wherever it is to a finished proposal. */
  const advance = async (from: SetupRunView) => {
    let current = from;
    for (const step of ['profile', 'script'] as const) {
      const needed =
        step === 'profile' ? current.status === 'scanned' : current.status === 'profiled';
      if (!needed) continue;
      setBusy(step);
      const res = await call(`/api/ai/setup/${current.id}/${step}`, 'POST');
      if (!res.run) {
        setStepError({ step, message: res.error || t('failed') });
        setBusy(null);
        return;
      }
      current = res.run;
      adopt(current);
    }
    setBusy(null);
  };

  const start = async (from: { url: string; text: string }) => {
    material.current = from;
    setStepError(null);
    setBusy('read');
    const res = await call('/api/ai/setup', 'POST', from);
    if (!res.run) {
      setStepError({ step: 'read', message: res.error || t('failed') });
      setBusy(null);
      return;
    }
    setApplyScript(true);
    setApplyDocs(true);
    setApplyStages(true);
    setShowProposal(false);
    adopt(res.run);
    await advance(res.run);
  };

  const retry = async () => {
    if (!stepError) return;
    const failed = stepError.step;
    setStepError(null);
    if (failed === 'read' || !run) await start(material.current);
    else await advance(run);
  };

  const apply = async () => {
    if (!run) return;
    setBusy('apply');
    const res = await call(`/api/ai/setup/${run.id}/apply`, 'POST', {
      script: scriptDraft,
      applyScript,
      applyDocs,
      applyStages: applyScript && applyStages,
    });
    setBusy(null);
    if (!res.run) {
      toast.error(res.error || t('failed'));
      return;
    }
    adopt(res.run);
    setShowProposal(false);
    if (res.warning) toast.warning(res.warning);
    else toast.success(t('appliedToast'));
    onChanged();
  };

  const undo = async () => {
    if (!run) return;
    setBusy('undo');
    const res = await call(`/api/ai/setup/${run.id}/undo`, 'POST');
    setBusy(null);
    setUndoOpen(false);
    if (!res.run) {
      toast.error(res.error || t('failed'));
      return;
    }
    adopt(res.run);
    toast.success(t('undoneToast'));
    onChanged();
  };

  const discard = async () => {
    if (!run) return;
    setBusy('discard');
    const res = await call(`/api/ai/setup/${run.id}`, 'DELETE');
    setBusy(null);
    if (res.error !== undefined) {
      toast.error(res.error || t('failed'));
      return;
    }
    draftOf.current = null;
    setRun(null);
    setScriptDraft('');
    toast.success(t('discardedToast'));
  };

  const working = busy === 'read' || busy === 'profile' || busy === 'script';
  const interrupted =
    !working && !stepError && (run?.status === 'scanned' || run?.status === 'profiled');
  const showSteps = working || stepError !== null || interrupted;
  const canStart =
    !blocker && !busy && (url.trim().length > 0 || (showExtra && extra.trim().length > 0));

  const startFromSite = () =>
    void start({ url: url.trim(), text: showExtra ? extra.trim() : '' });

  const stepState = (step: Step): 'done' | 'active' | 'error' | 'pending' => {
    if (stepError?.step === step) return 'error';
    if (busy === step) return 'active';
    // While a new read is in flight the previous run's results are stale.
    if (busy === 'read') return 'pending';
    if (step === 'read') return run ? 'done' : 'pending';
    if (step === 'profile') return run?.profile ? 'done' : 'pending';
    return run?.script ? 'done' : 'pending';
  };

  const stepDetail = (step: Step): string | null => {
    if (stepState(step) !== 'done' || !run) return null;
    if (step === 'read') {
      const read = run.pages.filter((p) => p.ok).length;
      return read === 0 && run.hasExtraText
        ? t('stepReadNotes')
        : t('stepReadDone', { pages: read, chars: number.format(run.corpusChars) });
    }
    if (step === 'profile') return run.profile?.name || null;
    return t('stepScriptDone', { chars: number.format(run.script?.length ?? 0) });
  };

  const blockerText =
    blocker === 'not_anthropic'
      ? t('blockerNotAnthropic')
      : blocker === 'key_unreadable'
        ? t('blockerKeyUnreadable')
        : blocker === 'not_configured'
          ? t('blockerNotConfigured')
          : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Wand2 className="h-4 w-4 text-primary" /> {t('title')}
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {loading ? (
          <div className="flex justify-center py-6 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : (
          <>
            {blockerText && (
              <p className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                {blockerText}
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              {(['talk', 'site'] as const).map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant={mode === m ? 'secondary' : 'ghost'}
                  aria-pressed={mode === m}
                  onClick={() => setMode(m)}
                >
                  {t(m === 'talk' ? 'modeTalk' : 'modeSite')}
                </Button>
              ))}
            </div>

            {/* Hidden, not removed: looking at the other way in must not
                lose the conversation. */}
            <div className={cn('space-y-3', mode !== 'talk' && 'hidden')}>
              <SophieInterview
                disabled={busy !== null || blocker !== null}
                onBuild={(text) => void start({ url: '', text })}
              />
              <p className="text-xs text-muted-foreground">{t('sophie.costNote')}</p>
            </div>

            <div className={cn('space-y-3', mode !== 'site' && 'hidden')}>
              <div className="space-y-2">
                <Label htmlFor="ai-setup-url">{t('urlLabel')}</Label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    id="ai-setup-url"
                    type="text"
                    inputMode="url"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && canStart) startFromSite();
                    }}
                    placeholder={t('urlPlaceholder')}
                    disabled={busy !== null || blocker !== null}
                    maxLength={500}
                  />
                  <Button
                    onClick={startFromSite}
                    disabled={!canStart}
                    className="shrink-0"
                  >
                    {working ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : run ? (
                      <RotateCcw className="mr-2 h-4 w-4" />
                    ) : (
                      <Wand2 className="mr-2 h-4 w-4" />
                    )}
                    {run && !working ? t('startAgain') : t('start')}
                  </Button>
                </div>
              </div>

              <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-foreground">
                <Checkbox
                  checked={showExtra}
                  onCheckedChange={(v) => setShowExtra(v === true)}
                  disabled={busy !== null || blocker !== null}
                />
                {t('extraToggle')}
              </label>

              {showExtra && (
                <div className="space-y-1.5">
                  <Label htmlFor="ai-setup-extra" className="sr-only">
                    {t('extraLabel')}
                  </Label>
                  <Textarea
                    id="ai-setup-extra"
                    rows={5}
                    value={extra}
                    onChange={(e) => setExtra(e.target.value)}
                    placeholder={t('extraPlaceholder')}
                    disabled={busy !== null}
                    maxLength={SETUP_LIMITS.extraTextChars}
                  />
                  <p className="text-right text-xs text-muted-foreground">
                    {t('extraCount', {
                      count: number.format(extra.length),
                      max: number.format(SETUP_LIMITS.extraTextChars),
                    })}
                  </p>
                </div>
              )}

              <p className="text-xs text-muted-foreground">{t('costNote')}</p>
            </div>

            {showSteps && (
              <div
                className="rounded-md border border-border bg-muted/30 p-3"
                aria-live="polite"
              >
                <ol className="space-y-2.5">
                  {(['read', 'profile', 'script'] as const).map((step) => {
                    const state = stepState(step);
                    const detail = stepDetail(step);
                    return (
                      <li key={step} className="flex items-start gap-2.5 text-sm">
                        <span className="mt-0.5 shrink-0">
                          {state === 'done' ? (
                            <CheckCircle2 className="h-4 w-4 text-primary" />
                          ) : state === 'active' ? (
                            <Loader2 className="h-4 w-4 animate-spin text-primary" />
                          ) : state === 'error' ? (
                            <XCircle className="h-4 w-4 text-destructive" />
                          ) : (
                            <Circle className="h-4 w-4 text-muted-foreground/50" />
                          )}
                        </span>
                        <span className="min-w-0">
                          <span
                            className={cn(
                              'font-medium',
                              state === 'pending' ? 'text-muted-foreground' : 'text-foreground',
                            )}
                          >
                            {t(
                              step === 'read'
                                ? 'stepRead'
                                : step === 'profile'
                                  ? 'stepProfile'
                                  : 'stepScript',
                            )}
                          </span>
                          {detail && (
                            <span className="block break-words text-xs text-muted-foreground">
                              {detail}
                            </span>
                          )}
                          {state === 'error' && stepError && (
                            <span className="block break-words text-xs text-destructive">
                              {stepError.message}
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ol>
                {working && (
                  <p className="mt-3 text-xs text-muted-foreground">{t('stepWorking')}</p>
                )}
                {stepError && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={() => void retry()}
                    disabled={busy !== null}
                  >
                    <RotateCcw className="mr-2 h-3.5 w-3.5" /> {t('retryStep')}
                  </Button>
                )}
                {interrupted && run && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground">{t('interrupted')}</span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void advance(run)}
                      disabled={blocker !== null}
                    >
                      {t('continue')}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {run?.status === 'applied' && !working && (
              <div className="rounded-md border border-primary/30 bg-primary/5 p-3">
                <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <CheckCircle2 className="h-4 w-4 text-primary" /> {t('appliedTitle')}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t('appliedDesc', {
                    date: run.appliedAt
                      ? new Intl.DateTimeFormat(locale, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        }).format(new Date(run.appliedAt))
                      : '',
                  })}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                  {run.appliedScript && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-foreground">
                      <Check className="h-3 w-3 text-primary" /> {t('appliedScript')}
                    </span>
                  )}
                  {run.appliedScript && run.qualification && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-foreground">
                      <Check className="h-3 w-3 text-primary" /> {t('appliedQualification')}
                    </span>
                  )}
                  {run.appliedPipeline && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-foreground">
                      <Check className="h-3 w-3 text-primary" /> {t('appliedStages')}
                    </span>
                  )}
                  {run.appliedDocs > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-foreground">
                      <Check className="h-3 w-3 text-primary" />{' '}
                      {t('appliedDocs', { count: run.appliedDocs })}
                    </span>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setUndoOpen(true)}
                    disabled={busy !== null}
                  >
                    <Undo2 className="mr-2 h-3.5 w-3.5" /> {t('undo')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowProposal((v) => !v)}
                    aria-expanded={showProposal}
                  >
                    <ChevronDown
                      className={cn(
                        'mr-1 h-3.5 w-3.5 transition-transform',
                        showProposal && 'rotate-180',
                      )}
                    />
                    {showProposal ? t('hideProposal') : t('showProposal')}
                  </Button>
                </div>
              </div>
            )}

            {run?.profile &&
              !working &&
              (run.status === 'ready' || (run.status === 'applied' && showProposal)) && (
                <div className="space-y-5">
                  {run.status === 'ready' && (
                    <div>
                      <p className="text-sm font-semibold text-foreground">{t('reviewTitle')}</p>
                      <p className="text-sm text-muted-foreground">{t('reviewHint')}</p>
                    </div>
                  )}

                  <ProfileView profile={run.profile} />

                  <QualificationView qualification={run.qualification} />

                  {[
                    { title: t('sophie.stages'), items: run.stages, ordered: true },
                    { title: t('sophie.questions'), items: run.profile.questions ?? [] },
                    { title: t('sophie.rules'), items: run.profile.rules ?? [] },
                  ].map(({ title, items, ordered }) =>
                    items.length === 0 ? null : (
                      <div key={title} className="rounded-md border border-border px-3 py-2.5">
                        <p className="text-sm font-medium text-foreground">{title}</p>
                        <SetupList items={items} ordered={ordered} />
                      </div>
                    ),
                  )}

                  {run.profile.missing.length > 0 && (
                    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                      <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                        <AlertTriangle className="h-4 w-4 text-amber-500" /> {t('missingTitle')}
                      </p>
                      <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-sm text-foreground">
                        {run.profile.missing.map((m) => (
                          <li key={m} className="break-words">
                            {m}
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2 text-xs text-muted-foreground">{t('missingHint')}</p>
                    </div>
                  )}

                  {run.pages.length > 0 && (
                    <details className="group rounded-md border border-border">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
                        <span>
                          {t('pagesTitle')}{' '}
                          <span className="font-normal text-muted-foreground">
                            · {run.pages.filter((p) => p.ok).length}
                          </span>
                        </span>
                        <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
                      </summary>
                      <ul className="space-y-1.5 border-t border-border px-3 py-2 text-xs">
                        {run.pages.map((p) => (
                          <li key={p.url} className="flex items-start gap-2">
                            {p.ok ? (
                              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                            ) : (
                              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            )}
                            <span className="min-w-0">
                              <span className="text-foreground">
                                {t.has(`topics.${p.topic}`) ? t(`topics.${p.topic}`) : p.topic}
                              </span>
                              {!p.ok && (
                                <span className="text-muted-foreground"> · {t('pageSkipped')}</span>
                              )}
                              <a
                                href={p.url}
                                target="_blank"
                                rel="noopener noreferrer nofollow"
                                className="flex items-center gap-1 break-all text-muted-foreground hover:text-foreground hover:underline"
                              >
                                {p.url}
                                <ExternalLink className="h-3 w-3 shrink-0" />
                              </a>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}

                  <div className="space-y-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <Label htmlFor="ai-setup-script">{t('scriptTitle')}</Label>
                      <span className="text-xs text-muted-foreground">
                        {t('scriptChars', { count: number.format(scriptDraft.length) })}
                      </span>
                    </div>
                    <Textarea
                      id="ai-setup-script"
                      rows={14}
                      value={scriptDraft}
                      onChange={(e) => setScriptDraft(e.target.value)}
                      readOnly={run.status !== 'ready'}
                      disabled={busy !== null}
                      maxLength={SETUP_LIMITS.scriptMaxChars}
                      className="max-h-[26rem] overflow-y-auto font-mono text-xs leading-relaxed"
                    />
                    {run.status === 'ready' && (
                      <p className="text-xs text-muted-foreground">{t('scriptHint')}</p>
                    )}
                  </div>

                  {run.docs.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-sm font-medium text-foreground">{t('docsTitle')}</p>
                      <p className="text-xs text-muted-foreground">
                        {t('docsHint', { count: run.docs.length })}
                      </p>
                      <div className="divide-y divide-border rounded-md border border-border">
                        {run.docs.map((d) => (
                          <details key={d.title} className="group">
                            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm text-foreground [&::-webkit-details-marker]:hidden">
                              <span className="min-w-0 truncate">
                                {d.title.replace(SETUP_DOC_PREFIX, '')}
                              </span>
                              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                            </summary>
                            <pre className="whitespace-pre-wrap break-words border-t border-border bg-muted/30 px-3 py-2 font-sans text-xs text-muted-foreground">
                              {d.content}
                            </pre>
                          </details>
                        ))}
                      </div>
                    </div>
                  )}

                  {run.status === 'ready' && (
                    <div className="space-y-3 border-t border-border pt-4">
                      <label className="flex cursor-pointer items-start gap-2 text-sm text-foreground">
                        <Checkbox
                          className="mt-0.5"
                          checked={applyScript}
                          onCheckedChange={(v) => setApplyScript(v === true)}
                          disabled={busy !== null}
                        />
                        <span>
                          {t('applyScript')}
                          <span className="block text-xs text-muted-foreground">
                            {t('applyScriptHint')}
                          </span>
                        </span>
                      </label>
                      {run.stages.length > 0 && (
                        <label className="flex cursor-pointer items-start gap-2 text-sm text-foreground">
                          <Checkbox
                            className="mt-0.5"
                            checked={applyScript && applyStages}
                            onCheckedChange={(v) => setApplyStages(v === true)}
                            disabled={busy !== null || !applyScript}
                          />
                          <span>
                            {t('applyStages')}
                            <span className="block text-xs text-muted-foreground">
                              {t('applyStagesHint')}
                            </span>
                          </span>
                        </label>
                      )}
                      {run.docs.length > 0 && (
                        <label className="flex cursor-pointer items-start gap-2 text-sm text-foreground">
                          <Checkbox
                            className="mt-0.5"
                            checked={applyDocs}
                            onCheckedChange={(v) => setApplyDocs(v === true)}
                            disabled={busy !== null}
                          />
                          {t('applyDocs')}
                        </label>
                      )}
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <Button
                          variant="ghost"
                          onClick={() => void discard()}
                          disabled={busy !== null}
                        >
                          {busy === 'discard' && (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          )}
                          {t('discard')}
                        </Button>
                        <Button
                          onClick={() => void apply()}
                          disabled={
                            busy !== null ||
                            (!applyScript && !(applyDocs && run.docs.length > 0)) ||
                            (applyScript && scriptDraft.trim().length === 0)
                          }
                        >
                          {busy === 'apply' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                          {busy === 'apply' ? t('applying') : t('apply')}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
          </>
        )}
      </CardContent>

      <AlertDialog
        open={undoOpen}
        onOpenChange={(open) => {
          if (busy !== 'undo') setUndoOpen(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('undoConfirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('undoConfirmDesc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy === 'undo'}>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void undo()} disabled={busy === 'undo'}>
              {busy === 'undo' ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t('undoing')}
                </>
              ) : (
                t('undo')
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd className="mt-0.5 break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}

/**
 * How the agent will tell a good customer from a curious one with this
 * proposal: the signals it listens for and what each one weighs.
 */
function QualificationView({ qualification }: { qualification: AgentSalesProfile | null }) {
  const t = useTranslations('Settings.aiSetup');

  if (!qualification) {
    return (
      <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
        {t('qualifyNone')}
      </p>
    );
  }

  const heaviest = Math.max(...qualification.signals.map((s) => s.points));
  return (
    <div className="rounded-md border border-border">
      <div className="border-b border-border px-3 py-2.5">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t('qualifyTitle')}
        </p>
        <p className="mt-0.5 text-sm text-muted-foreground">{t('qualifyHint')}</p>
      </div>
      <ul className="divide-y divide-border/60 px-3">
        {qualification.signals.map((s) => (
          <li key={s.key} className="py-2">
            <div className="flex items-baseline justify-between gap-4">
              <span className="min-w-0 break-words text-sm text-foreground">{s.label}</span>
              <span className="shrink-0 text-sm font-medium tabular-nums text-foreground">
                {t('qualifyPoints', { points: s.points })}
              </span>
            </div>
            <div className="mt-1.5 h-1 rounded-full bg-muted" aria-hidden="true">
              <div
                className="h-1 rounded-full bg-primary/70"
                style={{ width: `${Math.round((s.points / heaviest) * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
      <p className="break-words border-t border-border px-3 py-2 text-sm text-foreground">
        {t('qualifyStep', { step: qualification.stepLabel })}
      </p>
    </div>
  );
}

function ProfileView({ profile }: { profile: BusinessProfile }) {
  const t = useTranslations('Settings.aiSetup');
  const contact = [
    ...profile.contact.phones,
    ...profile.contact.whatsapp.filter((w) => !profile.contact.phones.includes(w)),
    ...profile.contact.emails,
  ];

  return (
    <div className="rounded-md border border-border">
      <div className="border-b border-border px-3 py-2.5">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t('profileTitle')}
        </p>
        <p className="mt-0.5 break-words text-base font-semibold text-foreground">
          {profile.name}
        </p>
        {profile.summary && (
          <p className="mt-0.5 break-words text-sm text-muted-foreground">{profile.summary}</p>
        )}
      </div>

      <dl className="grid gap-x-6 gap-y-3 px-3 py-3 sm:grid-cols-2">
        <Field label={t('industry')}>{t(`industries.${profile.industry}`)}</Field>
        <Field label={t('sellsTo')}>{t(`sellsToValues.${profile.sellsTo}`)}</Field>
        {profile.customer && <Field label={t('customer')}>{profile.customer}</Field>}
        {profile.nextStep && <Field label={t('nextStep')}>{profile.nextStep}</Field>}
        {profile.tone && <Field label={t('tone')}>{profile.tone}</Field>}
        {profile.hours && <Field label={t('hours')}>{profile.hours}</Field>}
        {profile.locations.length > 0 && (
          <Field label={t('locations')}>{profile.locations.join(' · ')}</Field>
        )}
        {profile.coverage && <Field label={t('coverage')}>{profile.coverage}</Field>}
        {contact.length > 0 && <Field label={t('contact')}>{contact.join(' · ')}</Field>}
        {profile.payments && <Field label={t('payments')}>{profile.payments}</Field>}
        {profile.shipping && <Field label={t('shipping')}>{profile.shipping}</Field>}
        {profile.policies && <Field label={t('policies')}>{profile.policies}</Field>}
      </dl>

      {profile.offerings.length > 0 && (
        <div className="border-t border-border px-3 py-3">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t('offerings')}
          </p>
          <ul className="mt-1.5 divide-y divide-border/60">
            {profile.offerings.map((o) => (
              <li
                key={`${o.name}-${o.price}`}
                className="flex flex-col gap-0.5 py-1.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
              >
                <span className="min-w-0">
                  <span className="break-words text-sm text-foreground">{o.name}</span>
                  {o.detail && (
                    <span className="block break-words text-xs text-muted-foreground">
                      {o.detail}
                    </span>
                  )}
                </span>
                <span
                  className={cn(
                    'shrink-0 text-sm',
                    o.price ? 'font-medium text-foreground' : 'text-xs text-muted-foreground',
                  )}
                >
                  {o.price || t('noPrice')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {profile.objections.length > 0 && (
        <details className="group border-t border-border">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
            <span>
              {t('objections')}{' '}
              <span className="font-normal text-muted-foreground">
                · {profile.objections.length}
              </span>
            </span>
            <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>
          <ul className="space-y-2 border-t border-border px-3 py-2">
            {profile.objections.map((o) => (
              <li key={o.objection} className="text-sm">
                <span className="break-words font-medium text-foreground">{o.objection}</span>
                <span className="block break-words text-muted-foreground">{o.answer}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {profile.faqs.length > 0 && (
        <details className="group border-t border-border">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
            <span>
              {t('faqs')}{' '}
              <span className="font-normal text-muted-foreground">· {profile.faqs.length}</span>
            </span>
            <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>
          <ul className="space-y-2 border-t border-border px-3 py-2">
            {profile.faqs.map((f) => (
              <li key={f.question} className="text-sm">
                <span className="break-words font-medium text-foreground">{f.question}</span>
                <span className="block break-words text-muted-foreground">{f.answer}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
