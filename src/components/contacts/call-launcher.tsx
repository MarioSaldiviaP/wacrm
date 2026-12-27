'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, Phone, Sparkles } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  BRIEF_FIELDS,
  confirmationFor,
  MAX_BRIEF_TEXT,
  missingFields,
  type BriefField,
  type CallBrief,
} from '@/lib/voice/brief';
import { useVoiceConfig } from '@/hooks/use-voice-config';
import type { Contact } from '@/types';

/**
 * Prepares one call: say it in plain words, review the card, confirm
 * with the end of the number. Mount it to open it.
 */
export function CallLauncher({
  contact,
  objective = '',
  onClose,
  onStarted,
}: {
  /** Given from a contact's card: the number is theirs and fixed. */
  contact?: Contact;
  /** What is known to come next with them, to start from. */
  objective?: string;
  onClose: () => void;
  onStarted: (contactId: string) => void;
}) {
  const t = useTranslations('Contacts.callLauncher');
  const { config } = useVoiceConfig();
  const ownPhone = contact ? `+${contact.phone.replace(/\D/g, '')}` : '';
  const [text, setText] = useState('');
  const [brief, setBrief] = useState<CallBrief>({
    nombre: contact?.name ?? '',
    phone: ownPhone,
    empresa: contact?.company ?? '',
    origen: '',
    escenario: '',
    objetivo: objective,
  });
  const [read, setRead] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState<'reading' | 'calling' | null>(null);

  const missing = missingFields(brief);
  const confirmed = missing.length === 0 && confirmation === confirmationFor(brief.phone);

  // The confirmation is for the card as it was read: any change voids it.
  function change(next: CallBrief) {
    setBrief(next);
    setConfirmation('');
  }

  async function post(path: string, body: unknown, fallback: string) {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || fallback);
    return data;
  }

  async function readText() {
    setBusy('reading');
    try {
      const found = (await post('/api/voice/brief', { text }, t('readFailed'))).brief as CallBrief;
      change(
        contact
          ? {
              ...found,
              phone: ownPhone,
              nombre: found.nombre || (contact.name ?? ''),
              empresa: found.empresa || (contact.company ?? ''),
              objetivo: found.objetivo || objective,
            }
          : found,
      );
      setRead(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('readFailed'));
    } finally {
      setBusy(null);
    }
  }

  async function call() {
    setBusy('calling');
    try {
      const data = await post(
        '/api/voice/calls',
        { ...brief, request_id: requestId, confirmation },
        t('callFailed'),
      );
      toast.success(t('callStarted'));
      onStarted(data.contact_id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('callFailed'));
      // Another try is another request, confirmed again. If the phone
      // may be ringing already, the server holds the redial back.
      setRequestId(crypto.randomUUID());
      setConfirmation('');
      setBusy(null);
    }
  }

  const field = (name: BriefField) => {
    const props = {
      id: `call-${name}`,
      value: brief[name],
      maxLength: 1500,
      disabled: busy !== null || (name === 'phone' && !!contact),
      placeholder: t(`placeholders.${name}`),
      'aria-invalid': read && missing.includes(name),
      onChange: (e: { target: { value: string } }) =>
        change({ ...brief, [name]: e.target.value }),
    };
    const long = name === 'escenario' || name === 'objetivo';
    return (
      <div key={name} className={`space-y-1.5 ${long ? 'sm:col-span-2' : ''}`}>
        <Label htmlFor={props.id}>{t(`fields.${name}`)}</Label>
        {long ? <Textarea {...props} /> : <Input {...props} />}
      </div>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        // Who and what for are known: the hand goes to what is missing.
        initialFocus={() => (contact && missing[0] ? document.getElementById(`call-${missing[0]}`) : true)}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor="call-text">{t('textLabel')}</Label>
          <Textarea
            id="call-text"
            value={text}
            maxLength={MAX_BRIEF_TEXT}
            placeholder={t('textPlaceholder')}
            disabled={busy !== null}
            onChange={(e) => setText(e.target.value)}
          />
          <Button
            size="sm"
            variant="outline"
            onClick={readText}
            disabled={busy !== null || !text.trim()}
          >
            {busy === 'reading' ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Sparkles className="size-3.5" />
            )}
            {t('read')}
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">{BRIEF_FIELDS.map(field)}</div>

        {missing.length === 0 && (
          <div className="space-y-2 rounded-md border border-border bg-muted/50 p-3 text-sm">
            <p>{t('opening', { origen: brief.origen })}</p>
            <p className="font-medium">{t(config?.sample ? 'sampleWarning' : 'warning', { phone: brief.phone })}</p>
          </div>
        )}

        <DialogFooter className="sticky -bottom-4 z-1 items-center bg-popover">
          {missing.length > 0 && (
            <p role="status" className="text-sm max-sm:order-last sm:mr-auto">
              {t('missing', { fields: missing.map((name) => t(`fields.${name}`)).join(', ') })}
            </p>
          )}
          {missing.length === 0 && (
            <div className="flex items-center gap-3 text-sm max-sm:order-last sm:mr-auto">
              <Label htmlFor="call-confirm" className="leading-snug">{t('confirmLabel')}</Label>
              <Input
                id="call-confirm"
                className="w-20 shrink-0"
                inputMode="numeric"
                autoComplete="off"
                maxLength={4}
                value={confirmation}
                disabled={busy !== null}
                onChange={(e) => setConfirmation(e.target.value)}
              />
            </div>
          )}
          <Button variant="outline" onClick={onClose} disabled={busy !== null}>
            {t('cancel')}
          </Button>
          <Button onClick={call} disabled={!confirmed || busy !== null}>
            {busy === 'calling' ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Phone className="size-4" />
            )}
            {t('confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
