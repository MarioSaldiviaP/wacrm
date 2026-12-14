"use client";

import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { useBrand } from '@/hooks/use-brand';
import { BRAND_IDS, BRANDS, type BrandId } from '@/lib/brand';
import { cn } from '@/lib/utils';

// What each brand looks like, in three colours: surface, ink, accent.
// Swatches rather than logos — the Bossmaker isotype is never set on a
// plate, and its lime line would vanish on a white menu.
const SWATCH: Record<BrandId, { surface: string; ink: string; accent: string }> = {
  'wsp-commerce': { surface: '#ffffff', ink: '#14202a', accent: '#107a40' },
  'bossmaker-wsp': { surface: '#0b0c0e', ink: '#f2f3f5', accent: '#c4f82a' },
};

/**
 * Switches the app between its two brands. Picking one reloads the
 * page (the name lives in the title, the tab icon and the catalogue,
 * which the server renders) and remembers the choice for the business
 * in use, so each business comes back with its own brand.
 */
export function BrandSwitch({
  accountId,
  className,
}: {
  accountId?: string | null;
  className?: string;
}) {
  const t = useTranslations('Brand');
  const { brand, setBrand } = useBrand();

  return (
    <div
      role="radiogroup"
      aria-label={t('label')}
      className={cn('grid grid-cols-2 gap-2', className)}
    >
      {BRAND_IDS.map((id) => {
        const active = id === brand.id;
        const swatch = SWATCH[id];
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setBrand(id, accountId)}
            className={cn(
              'flex min-w-0 items-center gap-2 rounded-lg border px-2 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active
                ? 'border-primary bg-primary/10'
                : 'border-border hover:bg-muted',
            )}
          >
            <span
              aria-hidden
              className="relative h-7 w-7 shrink-0 rounded-md ring-1 ring-foreground/15"
              style={{ backgroundColor: swatch.surface }}
            >
              <span
                className="absolute left-1.5 top-1.5 h-1 w-3 rounded-full"
                style={{ backgroundColor: swatch.ink }}
              />
              <span
                className="absolute bottom-1.5 left-1.5 h-2 w-2 rounded-full"
                style={{ backgroundColor: swatch.accent }}
              />
            </span>
            <span
              className={cn(
                'min-w-0 flex-1 text-xs font-medium leading-tight',
                active ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {BRANDS[id].name}
            </span>
            {active && <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-primary" />}
          </button>
        );
      })}
    </div>
  );
}
