'use client';

import { useEffect, useMemo, useState } from 'react';
import { countAudience, type AudienceConfig } from '@/lib/broadcast-audience';
import {
  defaultScheduleTime,
  isValidScheduleTime,
  SCHEDULE_MAX_DELAY_MINUTES,
  toLocalInputValue,
} from '@/lib/broadcast-schedule-time';
import { phoneCountryOptions } from '@/lib/contacts/phone-country';
import { createClient } from '@/lib/supabase/client';
import { MessageTemplate } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ArrowLeft, Send, Loader2, Users, Save, CalendarClock } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

interface Step4Props {
  name: string;
  onNameChange: (name: string) => void;
  template: MessageTemplate;
  audience: AudienceConfig;
  /** Send now (no argument) or schedule for the given ISO time. */
  onSend: (scheduledAt?: string) => void;
  onSaveDraft?: () => void;
  onBack: () => void;
  isProcessing: boolean;
  progress: number;
}

export function Step4ScheduleSend({
  name,
  onNameChange,
  template,
  audience,
  onSend,
  onSaveDraft,
  onBack,
  isProcessing,
  progress,
}: Step4Props) {
  const t = useTranslations('Broadcasts.wizard');
  const tPhase = useTranslations('Pipelines.phases');
  const tOrigin = useTranslations('Origins');
  const locale = useLocale();
  const [showConfirm, setShowConfirm] = useState(false);
  const [estimatedReach, setEstimatedReach] = useState<number>(0);
  const [loadingReach, setLoadingReach] = useState(true);
  const [mode, setMode] = useState<'now' | 'schedule'>('now');
  const [scheduleInput, setScheduleInput] = useState(() =>
    toLocalInputValue(defaultScheduleTime()),
  );
  // datetime-local is read in the browser's own time zone.
  const scheduledDate = useMemo(() => new Date(scheduleInput), [scheduleInput]);
  const scheduleValid = mode === 'now' || isValidScheduleTime(scheduledDate);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const scheduledLabel = Number.isNaN(scheduledDate.getTime())
    ? ''
    : new Intl.DateTimeFormat(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
      }).format(scheduledDate);
  const isSchedule = mode === 'schedule';

  useEffect(() => {
    async function calculateReach() {
      setLoadingReach(true);
      try {
        setEstimatedReach((await countAudience(createClient(), audience)) ?? 0);
      } catch {
        setEstimatedReach(0);
      } finally {
        setLoadingReach(false);
      }
    }

    calculateReach();
  }, [audience]);

  const audienceLabel =
    audience.type === 'all'
      ? t('scheduleSend.audienceAll')
      : audience.type === 'stage'
        ? [
            [...(audience.phases ?? []).map((p) => tPhase(p)), ...(audience.stages ?? []).map((s) => s.name)],
            (audience.media ?? []).map((m) => tOrigin(m)),
          ].flatMap((names) => names.join(', ') || []).join(' · ')
      : audience.type === 'tags'
        ? t('scheduleSend.audienceTags')
        : audience.type === 'csv'
          ? t('scheduleSend.audienceCsv')
          : t('scheduleSend.audienceField');

  const countryLabel = audience.countryCode
    ? phoneCountryOptions(locale).find(
        (option) => option.callingCode === audience.countryCode,
      )?.label
    : undefined;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{t('scheduleSend.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('scheduleSend.subtitle')}
        </p>
      </div>

      {/* Broadcast Name */}
      <div>
        <label className="mb-1.5 block text-sm font-medium text-foreground">{t('scheduleSend.broadcastName')}</label>
        <Input
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder={t('scheduleSend.broadcastNamePlaceholder')}
          className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
        />
      </div>

      {/* When (wsp-1.9.0) */}
      <div className="space-y-3" data-schedule-mode={mode}>
        <p className="text-sm font-medium text-foreground">{t('scheduleSend.whenTitle')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {(['now', 'schedule'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              disabled={isProcessing}
              aria-pressed={mode === m}
              className="choice flex items-start gap-3 p-3 text-left"
            >
              {m === 'now' ? (
                <Send className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              ) : (
                <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              )}
              <span>
                <span className="block text-sm font-medium text-foreground">
                  {m === 'now' ? t('scheduleSend.modeNow') : t('scheduleSend.modeSchedule')}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {m === 'now'
                    ? t('scheduleSend.modeNowHint')
                    : t('scheduleSend.modeScheduleHint')}
                </span>
              </span>
            </button>
          ))}
        </div>
        {isSchedule && (
          <div className="rounded-xl border border-border bg-card/50 p-4 space-y-2">
            <label
              htmlFor="broadcast-scheduled-at"
              className="block text-sm font-medium text-foreground"
            >
              {t('scheduleSend.dateTime')}
            </label>
            <Input
              id="broadcast-scheduled-at"
              type="datetime-local"
              value={scheduleInput}
              min={toLocalInputValue(new Date())}
              onChange={(e) => setScheduleInput(e.target.value)}
              className="w-full max-w-xs border-border bg-muted text-foreground"
            />
            <p className="text-xs text-muted-foreground">
              {t('scheduleSend.timeZoneNote', {
                zone: timeZone,
                minutes: SCHEDULE_MAX_DELAY_MINUTES,
              })}
            </p>
            {!scheduleValid && (
              <p className="text-xs text-destructive">{t('scheduleSend.tooSoon')}</p>
            )}
          </div>
        )}
      </div>

      {/* Summary Card */}
      <div className="rounded-xl border border-border bg-card/50 p-4 space-y-3">
        <p className="text-sm font-medium text-foreground">{t('scheduleSend.summary')}</p>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.template')}</p>
            <p className="text-foreground">{template.name}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.audience')}</p>
            <p className="text-foreground">{audienceLabel}</p>
            {countryLabel && (
              <p className="text-xs text-muted-foreground">{countryLabel}</p>
            )}
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.estimatedReach')}</p>
            <div className="flex items-center gap-1.5">
              {loadingReach ? (
                <Loader2 className="h-3 w-3 animate-spin text-primary" />
              ) : (
                <>
                  <Users className="h-3.5 w-3.5 text-primary" />
                  <p className="font-medium text-foreground">{estimatedReach.toLocaleString()}</p>
                </>
              )}
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.language')}</p>
            <p className="text-foreground">{template.language ?? 'en_US'}</p>
          </div>
          <div className="col-span-2">
            <p className="text-xs text-muted-foreground">{t('scheduleSend.sendsAt')}</p>
            <p className="text-foreground first-letter:uppercase" data-sends-at>
              {isSchedule && scheduleValid ? scheduledLabel : t('scheduleSend.sendsNow')}
            </p>
          </div>
        </div>
      </div>

      {/* Processing overlay */}
      {isProcessing && (
        <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <p className="text-sm font-medium text-foreground">{t('scheduleSend.sending')}</p>
            </div>
            <span className="text-xs font-medium text-primary">{progress}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-muted">
            <div
              className="h-1.5 rounded-full bg-primary transition-all duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <Button
          variant="outline"
          onClick={onBack}
          disabled={isProcessing}
          className="border-border text-muted-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('back')}
        </Button>

        <div className="flex items-center gap-2">
          {onSaveDraft && (
            <Button
              variant="outline"
              onClick={onSaveDraft}
              disabled={!name.trim() || isProcessing}
              className="border-border text-muted-foreground hover:bg-muted disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {t('scheduleSend.saveDraft')}
            </Button>
          )}

          <Dialog open={showConfirm} onOpenChange={setShowConfirm}>
          <DialogTrigger
            render={
              <Button
                disabled={!name.trim() || isProcessing || !scheduleValid}
                className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              />
            }
          >
            {isSchedule ? <CalendarClock className="h-4 w-4" /> : <Send className="h-4 w-4" />}
            {isSchedule ? t('scheduleSend.scheduleButton') : t('scheduleSend.sendNow')}
          </DialogTrigger>
          <DialogContent className="border-border bg-popover sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-popover-foreground">
                {isSchedule ? t('scheduleSend.confirmScheduleTitle') : t('scheduleSend.confirmTitle')}
              </DialogTitle>
              <DialogDescription className="text-muted-foreground">
                {isSchedule
                  ? t.rich('scheduleSend.confirmScheduleDesc', {
                      count: estimatedReach,
                      template: template.name,
                      when: scheduledLabel,
                      b: (chunks) => (
                        <span className="font-medium text-popover-foreground">{chunks}</span>
                      ),
                    })
                  : t.rich('scheduleSend.confirmDesc', {
                      count: estimatedReach,
                      template: template.name,
                      b: (chunks) => (
                        <span className="font-medium text-popover-foreground">{chunks}</span>
                      ),
                    })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setShowConfirm(false)}
                className="border-border text-muted-foreground"
              >
                {t('cancel')}
              </Button>
              <Button
                onClick={() => {
                  setShowConfirm(false);
                  if (isSchedule) onSend(scheduledDate.toISOString());
                  else onSend();
                }}
                className="bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {isSchedule ? <CalendarClock className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                {isSchedule ? t('scheduleSend.scheduleButton') : t('scheduleSend.sendNow')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </div>
      </div>
    </div>
  );
}
