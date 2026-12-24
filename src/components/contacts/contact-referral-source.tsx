'use client';

import { useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';

import { WAY_ICON } from '@/components/stream/origins';
import { useCan } from '@/hooks/use-can';
import { MEDIA, mediumOf, SYSTEMS, type Medium } from '@/lib/contacts/media';
import {
  parseReferral,
  safeReferralUrl,
  type ContactReferralSource,
} from '@/lib/contacts/referral-source';
import { loadOrigins, type Origin } from '@/lib/engine/origin';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type { Contact } from '@/types';

interface ContactReferralSourceProps {
  referralSource: unknown;
  receivedAt?: string | null;
  /** What the account has on record, for when nothing says it. */
  seen?: Origin;
  /** Says it by hand; null leaves it to what is on record. */
  onMedium?: (medium: Medium | null) => void;
  className?: string;
}

export function ContactReferralSourceLine({
  referralSource,
  receivedAt,
  seen,
  onMedium,
  className,
}: ContactReferralSourceProps) {
  const t = useTranslations('Origins');
  const format = useFormatter();
  const referral = parseReferral(referralSource);
  const medium = mediumOf(referral) ?? seen?.key;
  if (!medium) return null;

  const Icon = WAY_ICON[medium];
  const sourceUrl = safeReferralUrl(referral?.source_url);
  const receivedDate = receivedAt ? new Date(receivedAt) : null;
  const detail = [
    referral ? referral.headline : seen?.what,
    receivedDate && !Number.isNaN(receivedDate.getTime())
      ? format.dateTime(receivedDate, { dateStyle: 'medium' })
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <p className={cn('flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground', className)}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="shrink-0">{t('cameFrom')}</span>
      <span className="relative inline-flex shrink-0 items-center gap-0.5 rounded-sm font-medium text-foreground has-[select:focus-visible]:ring-2 has-[select:focus-visible]:ring-ring">
        {t(medium)}
        {onMedium && (
          <>
            <ChevronDown aria-hidden className="size-3 text-muted-foreground" />
            <select
              aria-label={t('cameFrom')}
              value={referral?.medium ?? ''}
              onChange={(e) => onMedium((e.target.value || null) as Medium | null)}
              className="absolute inset-0 w-full cursor-pointer bg-popover text-popover-foreground opacity-0"
            >
              <option value="">{t('auto')}</option>
              {SYSTEMS.map((system) => (
                <optgroup key={system} label={t(system)}>
                  {(Object.keys(MEDIA) as Medium[])
                    .filter((m) => MEDIA[m] === system)
                    .map((m) => (
                      <option key={m} value={m}>
                        {t(m)}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </>
        )}
      </span>
      {sourceUrl && (
        <a
          href={sourceUrl}
          target="_blank"
          rel="noopener noreferrer nofollow"
          aria-label={t('open')}
          title={t('open')}
          className="shrink-0 hover:text-foreground"
        >
          <ExternalLink aria-hidden className="size-3" />
        </a>
      )}
      {detail && (
        <span className="min-w-0 truncate" title={detail}>
          {detail}
        </span>
      )}
    </p>
  );
}

/** Where a contact came from, and how to say it when it isn't known. */
export function ContactOrigin({
  contact,
  className,
}: {
  contact: Pick<Contact, 'id' | 'referral_source' | 'referral_received_at'>;
  className?: string;
}) {
  const t = useTranslations('Origins');
  const canEdit = useCan('send-messages');
  // What was said here, over what the contact came with.
  const [said, setSaid] = useState<{ id: string; referral: ContactReferralSource | null }>();
  const [seen, setSeen] = useState<{ id: string; origin?: Origin }>();
  const referral = said?.id === contact.id ? said.referral : parseReferral(contact.referral_source);

  useEffect(() => {
    let left = false;
    loadOrigins(createClient(), [contact.id])
      .then((all) => {
        if (!left) setSeen({ id: contact.id, origin: all.get(contact.id) });
      })
      .catch((error) => console.error('[contact origin]', error));
    return () => {
      left = true;
    };
  }, [contact.id, said]);

  async function say(medium: Medium | null) {
    const next = parseReferral({ ...referral, medium });
    const { error } = await createClient()
      .from('contacts')
      .update({ referral_source: next })
      .eq('id', contact.id);
    if (error) toast.error(t('notSaved'));
    else setSaid({ id: contact.id, referral: next });
  }

  return (
    <ContactReferralSourceLine
      referralSource={referral}
      receivedAt={contact.referral_received_at}
      seen={seen?.id === contact.id ? seen.origin : undefined}
      onMedium={canEdit ? say : undefined}
      className={className}
    />
  );
}
