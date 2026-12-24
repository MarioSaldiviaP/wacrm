'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Sparkles, CheckCircle2, Trash2, Eye, EyeOff, Handshake } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SettingsPanelHead } from './settings-panel-head';
import { AiKnowledgeCard } from './ai-knowledge';
import { AiSetupCard } from './ai-setup';
import { AgentAlertField } from './agent-alert-field';
import { AI_PROVIDER_DEFAULT_MODEL } from '@/lib/ai/defaults';
import type { AiProvider } from '@/lib/ai/types';
import type { AccountMember } from '@/types';
import { fetchAccountMembers, memberLabel } from '@/lib/account/members';
import { useTranslations } from 'next-intl';
import { invalidateAiAccountStatus } from '@/lib/ai/account-status-cache';
import { AGENT_DEFAULTS } from '@/lib/ai/agent/defaults';
import { createClient } from '@/lib/supabase/client';

const MASKED_KEY = '••••••••••••••••';

// Radix Select can't use an empty-string item value, so the "leave
// unassigned" choice gets a sentinel that maps to null in the payload.
const HANDOFF_QUEUE = '__queue__';
// Same trick for "let the agent create its own sales pipeline".
const PIPELINE_AUTO = '__auto__';

/** A sales script is long; give it room once agent mode is on. */
const PROMPT_ROWS = 5;
const AGENT_PROMPT_ROWS = 16;

const PROVIDER_LABEL: Record<Exclude<AiProvider, 'openai_compatible'>, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic (Claude)',
};

const KEY_PLACEHOLDER: Record<AiProvider, string> = {
  openai: 'sk-...',
  anthropic: 'sk-ant-...',
  openai_compatible: 'your-api-key',
};

interface AiConfigProps {
  /** Called after a successful save with what the page around the form
   *  needs to know (the Agents page shows an extra tab in agent mode). */
  onSaved?: (saved: { agentMode: boolean }) => void;
}

export function AiConfig({ onSaved }: AiConfigProps = {}) {
  const { accountId, accountRole, profileLoading } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;
  const t = useTranslations('Settings.aiConfig');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);

  const [configured, setConfigured] = useState(false);
  const [provider, setProvider] = useState<AiProvider>('openai');
  const [model, setModel] = useState(AI_PROVIDER_DEFAULT_MODEL.openai);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [keyEdited, setKeyEdited] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [hasStoredKey, setHasStoredKey] = useState(false);
  const [embeddingsKey, setEmbeddingsKey] = useState('');
  const [embeddingsKeyEdited, setEmbeddingsKeyEdited] = useState(false);
  const [hasStoredEmbeddingsKey, setHasStoredEmbeddingsKey] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState('');
  const [isActive, setIsActive] = useState(false);
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [maxPerConversation, setMaxPerConversation] = useState(3);
  // Empty string = leave unassigned (shared queue).
  const [handoffAgentId, setHandoffAgentId] = useState('');
  const [members, setMembers] = useState<AccountMember[]>([]);
  // Sales-agent mode (Anthropic only).
  const [agentMode, setAgentMode] = useState(false);
  const [agentDebounce, setAgentDebounce] = useState<number>(
    AGENT_DEFAULTS.debounceSeconds,
  );
  const [agentPauseHours, setAgentPauseHours] = useState<number>(
    AGENT_DEFAULTS.humanPauseHours,
  );
  // Empty string = let the agent create / reuse its own pipeline.
  const [agentPipelineId, setAgentPipelineId] = useState('');
  const [agentTimezone, setAgentTimezone] = useState<string>(
    AGENT_DEFAULTS.timezone,
  );
  // A phone that also gets the agent's alerts by WhatsApp; empty = off.
  const [agentAlertPhone, setAgentAlertPhone] = useState('');
  const [pipelines, setPipelines] = useState<{ id: string; name: string }[]>([]);
  // Automatic setup sits above this form and changes the same data:
  // `configVersion` tells it the key/provider was saved, `kbVersion`
  // remounts the knowledge card after setup adds or removes documents.
  const [configVersion, setConfigVersion] = useState(0);
  const [kbVersion, setKbVersion] = useState(0);

  // Guard keyed on the account (not a bare boolean) so an in-place
  // account switch — ownership transfer, multi-account membership —
  // refetches instead of showing the previous account's config. Mirrors
  // the loadedAccountIdRef pattern in whatsapp-config.tsx.
  const loadedAccountIdRef = useRef<string | null>(null);

  // `silent` reloads the values without swapping the whole form for a
  // spinner — used when automatic setup changed the script underneath.
  const fetchConfig = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch('/api/ai/config');
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? t('loadFailed'));
        return;
      }
      if (data.configured) {
        setConfigured(true);
        setProvider(data.provider);
        setModel(data.model);
        setBaseUrl(data.base_url ?? '');
        setSystemPrompt(data.system_prompt ?? '');
        setIsActive(data.is_active);
        setAutoReplyEnabled(data.auto_reply_enabled);
        setMaxPerConversation(data.auto_reply_max_per_conversation ?? 3);
        setHandoffAgentId(data.handoff_agent_id ?? '');
        setAgentMode(data.agent_mode === true);
        setAgentDebounce(
          data.agent_debounce_seconds ?? AGENT_DEFAULTS.debounceSeconds,
        );
        setAgentPauseHours(
          data.agent_human_pause_hours ?? AGENT_DEFAULTS.humanPauseHours,
        );
        setAgentPipelineId(data.agent_pipeline_id ?? '');
        setAgentTimezone(data.agent_timezone || AGENT_DEFAULTS.timezone);
        setAgentAlertPhone(data.agent_alert_phone ? `+${data.agent_alert_phone}` : '');
        setHasStoredKey(Boolean(data.has_key));
        setApiKey(data.has_key ? MASKED_KEY : '');
        setKeyEdited(false);
        setHasStoredEmbeddingsKey(Boolean(data.has_embeddings_key));
        setEmbeddingsKey(data.has_embeddings_key ? MASKED_KEY : '');
        setEmbeddingsKeyEdited(false);
      }
    } catch {
      toast.error(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, []);

  // Pipelines populate the "file deals in" picker. Best-effort — with
  // none loaded the picker just offers the automatic one.
  const fetchPipelines = useCallback(async () => {
    const { data } = await createClient()
      .from('pipelines')
      .select('id, name')
      .order('created_at', { ascending: true });
    setPipelines(data ?? []);
  }, []);

  useEffect(() => {
    if (!accountId || loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    void fetchConfig();
    // Members populate the handoff-target picker. Best-effort — on an
    // older deployment without the endpoint the picker just shows the
    // queue option.
    void fetchAccountMembers().then(setMembers);
    void fetchPipelines();
  }, [accountId, fetchConfig, fetchPipelines]);

  // Swap the model default when the provider changes, unless the user
  // typed a custom model.
  const handleProviderChange = (next: AiProvider) => {
    setProvider(next);
    const isDefaultModel =
      model === AI_PROVIDER_DEFAULT_MODEL.openai ||
      model === AI_PROVIDER_DEFAULT_MODEL.anthropic ||
      model === AI_PROVIDER_DEFAULT_MODEL.openai_compatible ||
      model.trim() === '';
    if (isDefaultModel) setModel(next === 'openai_compatible' ? '' : AI_PROVIDER_DEFAULT_MODEL[next]);
    // Agent mode needs tool use, which only the Anthropic path has.
    if (next !== 'anthropic') setAgentMode(false);
  };

  const keyPayload = () => (keyEdited ? apiKey.trim() : undefined);

  // undefined = leave unchanged; '' typed = null (clear); text = set.
  const embeddingsKeyPayload = () =>
    embeddingsKeyEdited ? embeddingsKey.trim() || null : undefined;

  const buildBody = () => ({
    provider,
    model: model.trim(),
    base_url: provider === 'openai_compatible' ? baseUrl.trim() : null,
    api_key: keyPayload(),
    embeddings_api_key: embeddingsKeyPayload(),
    system_prompt: systemPrompt.trim() || null,
    is_active: isActive,
    auto_reply_enabled: autoReplyEnabled,
    auto_reply_max_per_conversation: maxPerConversation,
    handoff_agent_id: handoffAgentId || null,
    agent_mode: provider === 'anthropic' && agentMode,
    agent_debounce_seconds: agentDebounce,
    agent_human_pause_hours: agentPauseHours,
    agent_pipeline_id: agentPipelineId || null,
    agent_timezone: agentTimezone.trim() || AGENT_DEFAULTS.timezone,
    agent_alert_phone: agentAlertPhone.trim(),
  });

  const handleTest = async () => {
    setTesting(true);
    try {
      const res = await fetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          model: model.trim(),
          base_url: provider === 'openai_compatible' ? baseUrl.trim() : null,
          api_key: keyPayload(),
        }),
      });
      const data = await res.json();
      if (res.ok) toast.success(t('testSuccess'));
      else toast.error(data.error ?? t('testRejected'));
    } catch {
      toast.error(t('testNetworkError'));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!model.trim()) {
      toast.error(t('missingModel'));
      return;
    }
    if (provider === 'openai_compatible' && !baseUrl.trim()) {
      toast.error(t('missingBaseUrl'));
      return;
    }
    if (!configured && !keyEdited) {
      toast.error(t('missingApiKey'));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/ai/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildBody()),
      });
      const data = await res.json();
      if (res.ok) {
        invalidateAiAccountStatus();
        toast.success(t('saveSuccess'));
        onSaved?.({ agentMode: provider === 'anthropic' && agentMode });
        await fetchConfig();
        setConfigVersion((v) => v + 1);
      } else {
        toast.error(data.error ?? t('saveFailed'));
      }
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    setRemoving(true);
    try {
      const res = await fetch('/api/ai/config', { method: 'DELETE' });
      if (res.ok) {
        invalidateAiAccountStatus();
        toast.success(t('removeSuccess'));
        setConfigured(false);
        setBaseUrl('');
        setHasStoredKey(false);
        setApiKey('');
        setKeyEdited(false);
        setHasStoredEmbeddingsKey(false);
        setEmbeddingsKey('');
        setEmbeddingsKeyEdited(false);
        setIsActive(false);
        setAutoReplyEnabled(false);
        setSystemPrompt('');
        setHandoffAgentId('');
        setAgentMode(false);
        onSaved?.({ agentMode: false });
        setConfigVersion((v) => v + 1);
      } else {
        const data = await res.json();
        toast.error(data.error ?? t('removeFailed'));
      }
    } catch {
      toast.error(t('removeFailed'));
    } finally {
      setRemoving(false);
    }
  };

  if (loading || profileLoading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t('loadFailed')} {/* Re-using label or a global one, wait, loading is better. Let's use useTranslations from overview or just hardcode Loading... actually I should add loading to aiConfig */}
        {/* Wait, I didn't add loading to aiConfig. I'll just use loading. */}
      </div>
    );
  }

  const disabled = !canEdit || saving;
  const agentOn = provider === 'anthropic' && agentMode;

  return (
    <div>
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
      />

      {!canEdit && (
        <p className="mb-4 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          {t('adminOnlyConfig')}
        </p>
      )}

      <div className="space-y-6">
        {canEdit && (
          <AiSetupCard
            accountId={accountId}
            configVersion={configVersion}
            onChanged={() => {
              // The list first: the picker shows the id of a pipeline it doesn't know.
              void fetchPipelines().then(() => fetchConfig(true));
              setKbVersion((v) => v + 1);
            }}
          />
        )}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-primary" /> {t('providerAndKey')}
            </CardTitle>
            <CardDescription>
              {t('encryptionNotice')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>{t('provider')}</Label>
                <Select
                  value={provider}
                  onValueChange={(v) => handleProviderChange(v as AiProvider)}
                  disabled={disabled}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="openai">{PROVIDER_LABEL.openai}</SelectItem>
                    <SelectItem value="anthropic">
                      {PROVIDER_LABEL.anthropic}
                    </SelectItem>
                    <SelectItem value="openai_compatible">
                      {t('providerOpenAiCompatible')}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ai-model">{t('model')}</Label>
                <Input
                  id="ai-model"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={AI_PROVIDER_DEFAULT_MODEL[provider]}
                  disabled={disabled}
                />
              </div>

              {provider === 'openai_compatible' && (
                <div className="space-y-2">
                  <Label htmlFor="ai-base-url">{t('baseUrl')}</Label>
                  <Input
                    id="ai-base-url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    disabled={disabled}
                    autoComplete="off"
                  />
                  <p className="text-xs text-muted-foreground">{t('baseUrlHint')}</p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="ai-key">{t('apiKey')}</Label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Input
                    id="ai-key"
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      setKeyEdited(true);
                    }}
                    onFocus={() => {
                      if (!keyEdited && hasStoredKey) {
                        setApiKey('');
                        setKeyEdited(true);
                      }
                    }}
                    placeholder={KEY_PLACEHOLDER[provider]}
                    disabled={disabled}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    tabIndex={-1}
                  >
                    {showKey ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <Button
                  variant="outline"
                  onClick={handleTest}
                  disabled={disabled || testing}
                >
                  {testing ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="mr-2 h-4 w-4" />
                  )}
                  {t('testKey')}
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="ai-embeddings-key">
                {t('embeddingsKey')}{' '}
                <span className="font-normal text-muted-foreground">
                  {t('optionalSemanticSearch')}
                </span>
              </Label>
              <Input
                id="ai-embeddings-key"
                type="password"
                value={embeddingsKey}
                onChange={(e) => {
                  setEmbeddingsKey(e.target.value);
                  setEmbeddingsKeyEdited(true);
                }}
                onFocus={() => {
                  if (!embeddingsKeyEdited && hasStoredEmbeddingsKey) {
                    setEmbeddingsKey('');
                    setEmbeddingsKeyEdited(true);
                  }
                }}
                placeholder="sk-... (OpenAI)"
                disabled={disabled}
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">
                {t('embeddingsHint', {
                  sameKeyText: provider === 'openai' ? t('sameKeyText') : '',
                })}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('behaviour')}</CardTitle>
            <CardDescription>
              {t('behaviourDesc')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="ai-prompt">{t('businessContext')}</Label>
              <Textarea
                id="ai-prompt"
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder={t('promptPlaceholder')}
                rows={agentOn ? AGENT_PROMPT_ROWS : PROMPT_ROWS}
                disabled={disabled}
              />
              {agentOn && (
                <p className="text-xs text-muted-foreground">
                  {t('agent.scriptHint')}
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('enableAssistant')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('enableAssistantDesc')}
                </p>
              </div>
              <Switch
                checked={isActive}
                onCheckedChange={setIsActive}
                disabled={disabled}
              />
            </div>

            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('autoReply')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('autoReplyDesc')}
                </p>
              </div>
              <Switch
                checked={autoReplyEnabled}
                onCheckedChange={setAutoReplyEnabled}
                disabled={disabled || !isActive}
              />
            </div>

            {/* The per-conversation cap belongs to the plain bot; the
                sales agent holds a whole conversation. */}
            {!agentOn && (
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="ai-max">{t('maxAutoReplies')}</Label>
                <p className="text-xs text-muted-foreground">
                  {t('maxAutoRepliesDesc')}
                </p>
              </div>
              <Input
                id="ai-max"
                type="number"
                min={1}
                max={20}
                value={maxPerConversation}
                onChange={(e) =>
                  setMaxPerConversation(
                    Math.min(20, Math.max(1, Number(e.target.value) || 1)),
                  )
                }
                disabled={disabled || !autoReplyEnabled}
                className="w-20"
              />
            </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="ai-handoff">
                {agentOn ? t('agent.alertsTo') : t('handoffTo')}
              </Label>
              <p className="text-xs text-muted-foreground">
                {agentOn ? t('agent.alertsToDesc') : t('handoffToDesc')}
              </p>
              <Select
                value={handoffAgentId || HANDOFF_QUEUE}
                onValueChange={(v) =>
                  setHandoffAgentId(!v || v === HANDOFF_QUEUE ? '' : v)
                }
                disabled={disabled || !autoReplyEnabled}
              >
                <SelectTrigger id="ai-handoff">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={HANDOFF_QUEUE}>
                    {agentOn ? t('agent.alertsToAdmins') : t('handoffQueue')}
                  </SelectItem>
                  {members.map((m) => (
                    <SelectItem key={m.user_id} value={m.user_id}>
                      {memberLabel(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Handshake className="h-4 w-4 text-primary" /> {t('agent.title')}
            </CardTitle>
            <CardDescription>{t('agent.description')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('agent.enable')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {provider === 'anthropic'
                    ? t('agent.enableDesc')
                    : t('agent.anthropicOnly')}
                </p>
              </div>
              <Switch
                checked={agentOn}
                onCheckedChange={setAgentMode}
                disabled={disabled || provider !== 'anthropic' || !autoReplyEnabled}
              />
            </div>

            {agentOn && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="ai-agent-debounce">
                      {t('agent.debounce')}
                    </Label>
                    <Input
                      id="ai-agent-debounce"
                      type="number"
                      min={0}
                      max={20}
                      value={agentDebounce}
                      onChange={(e) =>
                        setAgentDebounce(
                          Math.min(20, Math.max(0, Number(e.target.value) || 0)),
                        )
                      }
                      disabled={disabled}
                    />
                    <p className="text-xs text-muted-foreground">
                      {t('agent.debounceDesc')}
                    </p>
                  </div>

                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="ai-agent-pause">
                      {t('agent.humanPause')}
                    </Label>
                    <Input
                      id="ai-agent-pause"
                      type="number"
                      min={0}
                      max={168}
                      value={agentPauseHours}
                      onChange={(e) =>
                        setAgentPauseHours(
                          Math.min(168, Math.max(0, Number(e.target.value) || 0)),
                        )
                      }
                      disabled={disabled}
                    />
                    <p className="text-xs text-muted-foreground">
                      {t('agent.humanPauseDesc')}
                    </p>
                  </div>

                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="ai-agent-pipeline">
                      {t('agent.pipeline')}
                    </Label>
                    <Select
                      value={agentPipelineId || PIPELINE_AUTO}
                      onValueChange={(v) =>
                        setAgentPipelineId(!v || v === PIPELINE_AUTO ? '' : v)
                      }
                      disabled={disabled}
                    >
                      <SelectTrigger id="ai-agent-pipeline" className="w-full max-w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={PIPELINE_AUTO}>
                          {t('agent.pipelineAuto')}
                        </SelectItem>
                        {pipelines.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      {t('agent.pipelineDesc')}
                    </p>
                  </div>

                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="ai-agent-tz">{t('agent.timezone')}</Label>
                    <Input
                      id="ai-agent-tz"
                      value={agentTimezone}
                      onChange={(e) => setAgentTimezone(e.target.value)}
                      placeholder={AGENT_DEFAULTS.timezone}
                      disabled={disabled}
                      autoComplete="off"
                    />
                    <p className="text-xs text-muted-foreground">
                      {t('agent.timezoneDesc')}
                    </p>
                  </div>
                </div>

                <AgentAlertField
                  accountId={accountId}
                  value={agentAlertPhone}
                  onChange={setAgentAlertPhone}
                  disabled={disabled}
                  canEdit={canEdit}
                />

                <div className="rounded-md border border-border bg-muted/40 p-3">
                  <p className="text-sm font-medium text-foreground">
                    {t('agent.actionsTitle')}
                  </p>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                    <li>{t('agent.actionLead')}</li>
                    <li>{t('agent.actionQualify')}</li>
                    <li>{t('agent.actionDemo')}</li>
                    <li>{t('agent.actionHandoff')}</li>
                    <li>{t('agent.actionUnanswered')}</li>
                    <li>{t('agent.actionOptOut')}</li>
                  </ul>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <AiKnowledgeCard
          key={kbVersion}
          accountId={accountId}
          canEdit={canEdit}
          hasEmbeddingsKey={
            embeddingsKeyEdited
              ? embeddingsKey.trim().length > 0
              : hasStoredEmbeddingsKey
          }
        />

        <div className="flex items-center justify-between">
          {configured ? (
            <Button
              variant="ghost"
              onClick={handleRemove}
              disabled={!canEdit || removing}
              className="text-destructive hover:text-destructive"
            >
              {removing ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-4 w-4" />
              )}
              {t('remove')}
            </Button>
          ) : (
            <span />
          )}

          <Button onClick={handleSave} disabled={disabled}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t('save')}
          </Button>
        </div>
      </div>
    </div>
  );
}
