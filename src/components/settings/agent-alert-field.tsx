'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { BellRing, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createClient } from '@/lib/supabase/client';
import {
  TEAM_ALERT_TEMPLATE,
  teamAlertBodyFor,
  teamAlertSubmitPayload,
} from '@/lib/ai/agent/team-alert-template';

// ------------------------------------------------------------
// "Alert by WhatsApp" block of the Sales agent card.
//
// A phone that also gets the agent's alerts, the state of the template
// those alerts use, and what happened to the last one. The number is
// saved with the rest of the form; the template is submitted to Meta
// from here, once, because an alert cannot be sent without it.
// ------------------------------------------------------------

export type TemplateState = 'loading' | 'missing' | 'pending' | 'approved' | 'rejected';

interface LastAlert {
  status: 'sent' | 'failed';
  error: string | null;
  created_at: string;
}

export function stateOf(statuses: string[]): TemplateState {
  const all = statuses.map((s) => s.toUpperCase());
  if (all.includes('APPROVED')) return 'approved';
  if (all.includes('PENDING') || all.includes('DRAFT')) return 'pending';
  if (all.length > 0) return 'rejected';
  return 'missing';
}

export function AgentAlertField({
  accountId,
  value,
  onChange,
  disabled,
  canEdit,
}: {
  accountId: string | null;
  /** As typed: "+56 9 1234 5678". */
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  canEdit: boolean;
}) {
  const t = useTranslations('Settings.aiConfig.agent.alert');
  const format = useFormatter();
  const locale = useLocale();
  const [template, setTemplate] = useState<TemplateState>('loading');
  const [last, setLast] = useState<LastAlert | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const supabase = createClient();
    const [tpl, alerts] = await Promise.all([
      supabase
        .from('message_templates')
        .select('status')
        .eq('account_id', accountId)
        .eq('name', TEAM_ALERT_TEMPLATE),
      supabase
        .from('ai_team_alerts')
        .select('status, error, created_at')
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(1),
    ]);
    setTemplate(
      tpl.error ? 'missing' : stateOf((tpl.data ?? []).map((r) => String(r.status ?? ''))),
    );
    setLast(alerts.error ? null : ((alerts.data?.[0] as LastAlert | undefined) ?? null));
  }, [accountId]);

  useEffect(() => {
    void load();
  }, [load]);

  const createTemplate = async () => {
    setSubmitting(true);
    try {
      const res = await fetch('/api/whatsapp/templates/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(teamAlertSubmitPayload(locale)),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t('templateSubmitFailed'));
      toast.success(t('templateSubmitted'));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('templateSubmitFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3 rounded-md border border-border p-3" data-agent-alert>
      <div className="space-y-2">
        <Label htmlFor="ai-agent-alert-phone" className="flex items-center gap-2">
          <BellRing className="h-4 w-4 text-primary" /> {t('label')}
        </Label>
        <p className="text-xs text-muted-foreground">{t('description')}</p>
        <Input
          id="ai-agent-alert-phone"
          type="tel"
          inputMode="tel"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t('placeholder')}
          disabled={disabled}
          autoComplete="off"
          className="max-w-xs"
        />
        <p className="text-xs text-muted-foreground">{t('cost')}</p>
      </div>

      <div className="space-y-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">{t('templateLabel')}</span>
          <span
            data-alert-template-state={template}
            className={
              template === 'approved'
                ? 'font-medium text-primary'
                : template === 'rejected'
                  ? 'font-medium text-destructive'
                  : 'font-medium text-foreground'
            }
          >
            {t(`template.${template}`)}
          </span>
          {template === 'missing' && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={createTemplate}
              disabled={!canEdit || submitting}
            >
              {submitting && <Loader2 className="mr-2 h-3 w-3 animate-spin" />}
              {t('templateCreate')}
            </Button>
          )}
        </div>
        {template === 'missing' && (
          <p className="rounded-md bg-muted/50 p-2 text-muted-foreground" data-alert-template-text>
            {t('templateText')}{' '}
            <span className="text-foreground">«{teamAlertBodyFor(locale).body}»</span>
          </p>
        )}
        {last && (
          <p className="text-muted-foreground" data-alert-last={last.status}>
            {last.status === 'sent'
              ? t('lastSent', {
                  when: format.dateTime(new Date(last.created_at), {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }),
                })
              : t('lastFailed', {
                  when: format.dateTime(new Date(last.created_at), {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }),
                  reason: last.error ?? '—',
                })}
          </p>
        )}
      </div>
    </div>
  );
}
