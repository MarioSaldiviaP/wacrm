'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Loader2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { WAY_ICON } from '@/components/stream/origins';
import { fetchReachable, isAt, type AskedStage, type AudienceConfig, type Place } from '@/lib/broadcast-audience';
import { MEDIA, type Medium } from '@/lib/contacts/media';
import { loadOrigins, type Origin } from '@/lib/engine/origin';
import { EXIT_PHASES, PATH_PHASES, type Phase } from '@/lib/pipeline-path';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

const toggled = <T,>(list: T[] = [], one: T) => (list.includes(one) ? list.filter((x) => x !== one) : [...list, one]);

/** Who to write to by where they are and what brought them, with how many there are of each. */
export function StageAudience({
  audience,
  asked,
  onUpdate,
}: {
  audience: AudienceConfig;
  /** The stage it was asked for from. */
  asked?: AskedStage | null;
  onUpdate: (audience: AudienceConfig) => void;
}) {
  const t = useTranslations('Broadcasts.wizard.selectAudience');
  const tPhase = useTranslations('Pipelines.phases');
  const tOrigin = useTranslations('Origins');
  /** Everybody it could go to. */
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [origins, setOrigins] = useState(new Map<string, Origin>());

  const { countryCode } = audience;
  const without = audience.excludeTagIds?.join() ?? '';
  useEffect(() => {
    let live = true;
    fetchReachable(createClient(), { countryCode, excludeTagIds: without ? without.split(',') : [] }).then(
      (all) => {
        if (!live) return;
        setPlaces(all);
        setFailed(false);
      },
      (err) => {
        console.error('[stage audience]', err);
        if (live) setFailed(true);
      },
    );
    return () => void (live = false);
  }, [countryCode, without]);

  const chosen = (places ?? []).filter((p) => isAt(p, audience)).map((p) => p.contact_id).join();
  useEffect(() => {
    if (!chosen) return;
    let live = true;
    loadOrigins(createClient(), chosen.split(',')).then(
      (found) => live && setOrigins(found),
      (err) => console.error('[stage audience]', err),
    );
    return () => void (live = false);
  }, [chosen]);

  if (failed) return <Box><p className="text-xs text-muted-foreground">{t('errorLoadStages')}</p></Box>;
  if (!places) return <Box><Loader2 className="h-5 w-5 animate-spin text-primary" /></Box>;

  const phase = (key: Phase) => (
    <Pick
      key={key}
      on={!!audience.phases?.includes(key)}
      count={places.filter((p) => p.phase === key).length}
      title={tPhase(`what.${key}`)}
      onClick={() => onUpdate({ ...audience, phases: toggled(audience.phases, key) })}
    >
      {tPhase(key)}
    </Pick>
  );
  const only = !!audience.stages?.length;
  const from = chosen ? chosen.split(',').map((id) => origins.get(id)?.key) : [];
  const media = (Object.keys(MEDIA) as Medium[])
    .map((key) => ({ key, count: from.filter((f) => f === key).length, on: !!audience.media?.includes(key) }))
    .filter((m) => m.count || m.on);

  return (
    <Box>
      <p className="mb-3 text-sm font-medium text-foreground">{t('whereAre')}</p>
      {asked && (
        // It goes to that one: taking it off shows the rest, and it can be put back.
        <div className={cn('flex flex-wrap gap-2', !only && 'mb-2')}>
          <Pick
            on={only}
            count={places.filter((p) => p.stage_id === asked.id).length}
            title={only ? t('otherStages') : undefined}
            onClick={() => onUpdate({ ...audience, phases: undefined, stages: only ? undefined : [asked] })}
          >
            {only && <X aria-hidden className="size-3.5" />}
            {t('onlyStage', { name: asked.name })}
          </Pick>
        </div>
      )}
      {!only && (
        <>
          <div className="flex flex-wrap gap-2">{PATH_PHASES.map(phase)}</div>
          <div className="mt-2 flex flex-wrap gap-2">{EXIT_PHASES.map(phase)}</div>
        </>
      )}
      {media.length > 0 && (
        <>
          <p className="mt-5 mb-3 text-sm font-medium text-foreground">{t('whereFrom')}</p>
          <div className="flex flex-wrap items-center gap-2">
            {media.map(({ key, count, on }) => {
              const Icon = WAY_ICON[key];
              return (
                <Pick key={key} on={on} count={count} onClick={() => onUpdate({ ...audience, media: toggled(audience.media, key) })}>
                  <Icon aria-hidden className="size-3.5" />
                  {tOrigin(key)}
                </Pick>
              );
            })}
          </div>
        </>
      )}
    </Box>
  );
}

const Box = ({ children }: { children: ReactNode }) => <div className="rounded-xl border border-border bg-card/50 p-4">{children}</div>;

const Pick = ({ on, count, children, ...button }: { on: boolean; count: number; children: ReactNode; title?: string; onClick: () => void }) => (
  <button type="button" aria-pressed={on} disabled={!on && !count} className="pill disabled:opacity-45" {...button}>
    {children}
    <b>{count}</b>
  </button>
);
