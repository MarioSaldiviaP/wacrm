'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Copy, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import { useVoiceConfig } from '@/hooks/use-voice-config';
import { createClient } from '@/lib/supabase/client';
import { SettingsPanelHead } from './settings-panel-head';

interface Option {
  id: string;
  label: string;
}

/** Select needs a value for "none"; the API takes null. */
const NONE = 'none';

/** Settings → Voice: the account's own ElevenLabs workspace. */
export function VoiceSettings() {
  const t = useTranslations('Settings.voice');
  const { account, accountId, canEditSettings, profileLoading } = useAuth();
  const { config, reload } = useVoiceConfig();
  const [options, setOptions] = useState<Record<'agents' | 'numbers' | 'voices', Option[]>>({
    agents: [],
    numbers: [],
    voices: [],
  });
  const [tags, setTags] = useState<Option[]>([]);
  const [apiKey, setApiKey] = useState('');
  const [secret, setSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const disabled = !canEditSettings || profileLoading || saving || !config;
  const hasKey = !!config?.has_key;

  useEffect(() => {
    if (!accountId) return;
    void createClient()
      .from('tags')
      .select('id, name')
      .eq('account_id', accountId)
      .order('name')
      .then(({ data }) => setTags((data ?? []).map((x) => ({ id: x.id, label: x.name }))));
  }, [accountId]);

  useEffect(() => {
    if (!hasKey || !canEditSettings) return;
    void fetch('/api/voice/options')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data && setOptions(data))
      .catch(() => {});
  }, [hasKey, canEditSettings]);

  async function save(patch: Record<string, string | boolean | null>, path = '/api/voice/config') {
    setSaving(true);
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t('saveFailed'));
      toast.success(t('saved'));
      if ('api_key' in patch) setApiKey('');
      if ('webhook_secret' in patch) setSecret('');
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  const picker = (
    field: 'agent_id' | 'phone_number_id' | 'completed_tag_id' | 'note_voice_id',
    list: Option[],
    needsKey = true,
  ) => {
    const value = config?.[field] ?? null;
    return (
      <div className="space-y-1.5">
        <Label htmlFor={`voice-${field}`}>{t(`${field}.label`)}</Label>
        <Select
          value={value ?? NONE}
          onValueChange={(v) => void save({ [field]: v === NONE ? null : v })}
          disabled={disabled || (needsKey && !hasKey)}
        >
          <SelectTrigger id={`voice-${field}`} className="w-full max-w-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{t('none')}</SelectItem>
            {/* Saved, but the key can't list it: still show what is in use. */}
            {value && !list.some((o) => o.id === value) && (
              <SelectItem value={value}>{value}</SelectItem>
            )}
            {list.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{t(`${field}.hint`)}</p>
      </div>
    );
  };

  const toggle = (field: 'outbound_enabled' | 'transcribe_enabled') => (
    <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
      <div>
        <Label htmlFor={`voice-${field}`}>{t(`${field}.label`)}</Label>
        <p className="mt-1 text-xs text-muted-foreground">{t(`${field}.hint`)}</p>
      </div>
      <Switch
        id={`voice-${field}`}
        checked={!!config?.[field]}
        onCheckedChange={(on) => void save({ [field]: on })}
        disabled={disabled || !hasKey}
      />
    </div>
  );

  const credential = (
    field: 'api_key' | 'webhook_secret',
    value: string,
    onChange: (v: string) => void,
    stored: boolean,
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={`voice-${field}`}>{t(`${field}.label`)}</Label>
      <div className="flex max-w-lg gap-2">
        <Input
          id={`voice-${field}`}
          type="password"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={stored ? t('stored') : ''}
          disabled={disabled}
        />
        <Button onClick={() => void save({ [field]: value })} disabled={disabled || !value.trim()}>
          {saving && <Loader2 className="size-4 animate-spin" />}
          {t('save')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t(`${field}.hint`)}</p>
    </div>
  );

  const webhookUrl =
    config?.id && typeof window !== 'undefined'
      ? `${window.location.origin}/api/voice/webhook/${config.id}`
      : null;

  return (
    <section className="max-w-3xl animate-in space-y-5 fade-in-50 duration-200">
      {account?.demo_world && <p className="text-sm">{t('demo')}</p>}
      <SettingsPanelHead title={t('title')} description={t('description')} />
      {!canEditSettings && !profileLoading && (
        <p className="text-sm text-muted-foreground">{t('adminOnly')}</p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t('connection.title')}</CardTitle>
          <CardDescription>{t('connection.description')}</CardDescription>
        </CardHeader>
        <CardContent>{credential('api_key', apiKey, setApiKey, hasKey)}</CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('after.title')}</CardTitle>
          <CardDescription>{t('after.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="voice-webhook-url">{t('webhookUrl')}</Label>
            {webhookUrl ? (
              <div className="flex max-w-lg gap-2">
                <Input id="voice-webhook-url" readOnly value={webhookUrl} />
                <Button
                  variant="outline"
                  aria-label={t('copy')}
                  title={t('copy')}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(webhookUrl)
                      .then(() => toast.success(t('copied')))
                      .catch(() => toast.error(t('copyFailed')))
                  }
                >
                  <Copy className="size-4" />
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t('webhookUrlPending')}</p>
            )}
            <p className="text-xs text-muted-foreground">{t('webhookUrlHint')}</p>
          </div>
          {credential('webhook_secret', secret, setSecret, !!config?.has_webhook_secret)}
          {picker('completed_tag_id', tags, false)}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('outgoing.title')}</CardTitle>
          <CardDescription>{t('outgoing.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {picker('agent_id', options.agents)}
          {picker('phone_number_id', options.numbers)}
          {toggle('outbound_enabled')}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('control.title')}</CardTitle>
          <CardDescription>{t('control.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          {config?.has_control_agent ? (
            <p className="text-sm">{t('control.on')}</p>
          ) : (
            <Button onClick={() => void save({}, '/api/voice/control')} disabled={disabled || !hasKey}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t('control.create')}
            </Button>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('whatsapp.title')}</CardTitle>
          <CardDescription>{t('whatsapp.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {toggle('transcribe_enabled')}
          {picker('note_voice_id', options.voices)}
        </CardContent>
      </Card>
    </section>
  );
}
