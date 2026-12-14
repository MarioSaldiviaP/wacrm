"use client";

import Image from 'next/image';
import { useBrand } from '@/hooks/use-brand';
import { cn } from '@/lib/utils';

/**
 * The isotype of the brand in use. Decorative by default: it always
 * sits next to the written name, so screen readers get the name once.
 *
 * `size` is the height; the width follows the mark's own proportion
 * (the Bossmaker isotype is taller than it is wide). `tone="icon"` is
 * the version used on its own — the tab icon, the sign-in screens.
 */
export function BrandMark({
  size = 32,
  tone = 'app',
  className,
}: {
  size?: number;
  tone?: 'app' | 'icon';
  className?: string;
}) {
  const { brand } = useBrand();
  return (
    <Image
      src={tone === 'icon' ? brand.iconSrc : brand.markSrc}
      alt=""
      aria-hidden
      width={Math.round(size * brand.markRatio)}
      height={size}
      // A static SVG: nothing for the image optimizer to do.
      unoptimized
      priority
      className={cn('shrink-0 select-none', className)}
    />
  );
}

/** The name, in the brand's two tones when it has them. */
export function BrandWordmark({ className }: { className?: string }) {
  const { brand } = useBrand();
  return (
    <span className={className}>
      {brand.wordmark.lead}
      {brand.wordmark.tail && (
        <span className="opacity-70"> {brand.wordmark.tail}</span>
      )}
    </span>
  );
}

/**
 * Mark + name + byline. Heads the sign-in, sign-up and password
 * screens. Stacked for WSP Commerce; in one line for Bossmaker, whose
 * brand rules never stack the isotype over the name.
 */
export function BrandLockup({ className }: { className?: string }) {
  const { brand } = useBrand();

  if (brand.lockup === 'inline') {
    return (
      <div className={cn('flex flex-col items-center gap-2', className)}>
        <div className="flex items-center gap-3">
          <BrandMark size={30} tone="icon" />
          <BrandWordmark className="text-[22px] font-medium tracking-[-0.01em] text-foreground" />
        </div>
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          {brand.byline}
        </p>
      </div>
    );
  }

  return (
    <div className={cn('flex flex-col items-center gap-2', className)}>
      <BrandMark size={48} tone="icon" />
      <div className="text-center leading-tight">
        <p className="text-lg font-bold tracking-tight text-foreground">
          {brand.name}
        </p>
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          {brand.byline}
        </p>
      </div>
    </div>
  );
}
