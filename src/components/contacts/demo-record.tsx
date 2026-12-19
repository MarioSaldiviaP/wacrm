'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useCan } from '@/hooks/use-can';
import {
  DEMO_TEXTS,
  INTERESTS,
  MAX_DEMO_TEXT,
  OUTCOMES,
  type DemoRecord,
} from '@/lib/voice/demo';

const EMPTY = 'empty';

/** The team's record of one demonstration and what came of it. */
export function DemoRecordForm({
  callId,
  record,
  onSaved,
}: {
  callId: string;
  record: DemoRecord;
  onSaved: () => void;
}) {
  const t = useTranslations('Contacts.demoRecord');
  const canEdit = useCan('send-messages');
  const isAdmin = useCan('edit-settings');
  const [form, setForm] = useState(record);
  const [saving, setSaving] = useState(false);
  const disabled = !canEdit || saving;
  const set = (patch: Partial<DemoRecord>) => setForm((f) => ({ ...f, ...patch }));

  async function save() {
    setSaving(true);
    try {
      // Only what changed here, so two people editing don't undo each other.
      const changed = Object.fromEntries(
        Object.entries(form).filter(([key, v]) => v !== record[key as keyof DemoRecord]),
      );
      if (Object.keys(changed).length > 0) {
        const res = await fetch(`/api/voice/calls/${callId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(changed),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || t('saveFailed'));
      }
      toast.success(t('saved'));
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  const choice = (
    name: 'interest' | 'outcome' | 'answered',
    value: string | null,
    options: { value: string; label: string }[],
    onChange: (value: string | null) => void,
  ) => (
    <div className="space-y-1">
      <Label htmlFor={`${name}-${callId}`}>{t(`fields.${name}`)}</Label>
      <Select
        value={value ?? EMPTY}
        onValueChange={(v) => onChange(v === EMPTY ? null : v)}
        disabled={disabled}
      >
        <SelectTrigger id={`${name}-${callId}`} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={EMPTY}>{t('noData')}</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  const note = (name: (typeof DEMO_TEXTS)[number] | 'case_authorization', off = disabled) => (
    <div key={name} className="space-y-1">
      <Label htmlFor={`${name}-${callId}`}>{t(`fields.${name}`)}</Label>
      <Textarea
        id={`${name}-${callId}`}
        className="min-h-10"
        value={form[name] ?? ''}
        maxLength={MAX_DEMO_TEXT}
        disabled={off}
        onChange={(e) => set({ [name]: e.target.value || null })}
      />
    </div>
  );

  return (
    <div className="mt-2 space-y-3">
      {choice(
        'answered',
        form.answered === null ? null : String(form.answered),
        [
          { value: 'true', label: t('yes') },
          { value: 'false', label: t('no') },
        ],
        (v) => set({ answered: v === null ? null : v === 'true' }),
      )}
      {choice(
        'interest',
        form.interest,
        INTERESTS.map((value) => ({ value, label: t(`interests.${value}`) })),
        (v) => set({ interest: v as DemoRecord['interest'] }),
      )}
      {DEMO_TEXTS.map((name) => note(name))}
      {choice(
        'outcome',
        form.outcome,
        OUTCOMES.map((value) => ({ value, label: t(`outcomes.${value}`) })),
        (v) => set({ outcome: v as DemoRecord['outcome'] }),
      )}
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={`case-${callId}`}>{t('fields.case_candidate')}</Label>
        <Switch
          id={`case-${callId}`}
          checked={form.case_candidate}
          onCheckedChange={(on) => set({ case_candidate: on })}
          disabled={disabled}
        />
      </div>
      {form.case_candidate && (
        <>
          {note('case_authorization', disabled || !isAdmin)}
          <p className="text-xs text-muted-foreground">{t('authorizationHint')}</p>
        </>
      )}
      {canEdit && (
        <Button size="sm" onClick={save} disabled={saving}>
          {saving && <Loader2 className="size-3.5 animate-spin" />}
          {t('save')}
        </Button>
      )}
    </div>
  );
}
