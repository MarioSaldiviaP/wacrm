'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, Phone } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { CALL_COLUMNS, CallCard, type VoiceCall } from '@/components/calls/call-card';
import { CallLauncher } from '@/components/contacts/call-launcher';
import { useCan } from '@/hooks/use-can';
import { useVoiceConfig } from '@/hooks/use-voice-config';
import { createClient } from '@/lib/supabase/client';
import type { Contact } from '@/types';

/** The contact's phone calls: summary, recording and transcript. */
export function ContactCallsTab({ contact }: { contact: Contact }) {
  const t = useTranslations('Contacts.detailView.callsTab');
  const { config } = useVoiceConfig();
  const isAdmin = useCan('edit-settings');
  const canCall = isAdmin && !!config?.outbound_enabled;
  const [calls, setCalls] = useState<VoiceCall[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await createClient()
      .from('voice_calls')
      .select(CALL_COLUMNS)
      .eq('contact_id', contact.id)
      .order('started_at', { ascending: false })
      .limit(50);
    setFailed(!!error);
    setCalls((data ?? []) as unknown as VoiceCall[]);
  }, [contact.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <div className="space-y-3">
      {canCall && (
        <Button size="sm" onClick={() => setDialogOpen(true)}>
          <Phone className="size-3.5" />
          {t('call')}
        </Button>
      )}

      {calls === null ? (
        <div className="flex justify-center py-8">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : failed || calls.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {failed ? t('loadFailed') : t('empty')}
        </p>
      ) : (
        calls.map((call) => <CallCard key={call.id} call={call} onSaved={load} />)
      )}

      {dialogOpen && (
        <CallLauncher
          contact={contact}
          onClose={() => setDialogOpen(false)}
          onStarted={() => {
            setDialogOpen(false);
            void load();
          }}
        />
      )}
    </div>
  );
}
