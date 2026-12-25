'use client';

import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';

import { LineEnd } from '@/components/stream/stream-legend';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { useAuth } from '@/hooks/use-auth';
import { usePolled } from '@/hooks/use-polled';
import type { EngineData, Piece } from '@/lib/engine/flow';

import { PARTS } from './settings-sections';

/** Who you are here and which parts of the system are missing. The ones already set up are folded: the rail beside names them too. */
export function SettingsOverview() {
  const { profile, accountRole } = useAuth();
  const { data, now } = usePolled<EngineData>('/api/engine', 60_000);
  const t = useTranslations('Engine');
  const tRoles = useTranslations('Settings.roles');
  const format = useFormatter();
  const name = profile?.full_name || profile?.email || '';
  const missing = data?.pieces.filter((p) => !p.configured) ?? [];
  const list = (pieces: Piece[]) => (
    <ul className="-mx-3 mt-3 grid gap-x-8 sm:grid-cols-2">
      {pieces.map((p) => {
        const { icon: Icon, href } = PARTS[p.key];
        return (
          <li key={p.key}>
            <Link
              href={href}
              title={p.setAt && p.setBy ? t('setBy', { name: p.setBy, when: format.relativeTime(new Date(p.setAt), now) }) : undefined}
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors hover:bg-(--fill-2) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <LineEnd still={!p.configured} />
              <Icon aria-hidden strokeWidth={1.5} className="size-4 shrink-0 text-(--ink-2)" />
              <span className="min-w-0 flex-1 truncate">{t(`pieces.${p.key}`)}</span>
              <span className="text-xs text-(--ink-2) tabular-nums">{p.configured ? p.count || '' : t('toSet')}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      <div className="flex items-center gap-4">
        <Avatar size="lg" className="size-14">
          {profile?.avatar_url && <AvatarImage src={profile.avatar_url} alt="" />}
          <AvatarFallback className="bg-(--fill-2) text-xl">{name.charAt(0).toUpperCase()}</AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="truncate text-base">{name}</p>
          <p className="truncate text-sm text-(--ink-2)">
            {[profile?.full_name && profile.email, accountRole && tRoles(accountRole)].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>

      {data && (
        <section className="mt-10">
          {missing.length > 0 && list(missing)}
          <details className="group mt-6">
            <summary className="-mx-3 flex w-fit cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-1 text-base transition-colors hover:bg-(--fill-2) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&::-webkit-details-marker]:hidden">
              {t('parts', { ready: data.pieces.length - missing.length, total: data.pieces.length })}
              <ChevronDown aria-hidden className="size-4 text-(--ink-2) transition-transform group-open:rotate-180" />
            </summary>
            {list(data.pieces.filter((p) => p.configured))}
          </details>
        </section>
      )}
    </>
  );
}
