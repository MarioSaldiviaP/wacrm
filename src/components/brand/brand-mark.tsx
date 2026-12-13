import Image from 'next/image';
import { BRAND } from '@/lib/brand';
import { cn } from '@/lib/utils';

/**
 * The WSP Commerce isotype. Decorative by default: it always sits next
 * to the written name, so screen readers get the name once.
 */
export function BrandMark({
  size = 32,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <Image
      src={BRAND.iconSrc}
      alt=""
      aria-hidden
      width={size}
      height={size}
      // A static SVG: nothing for the image optimizer to do.
      unoptimized
      priority
      className={cn('shrink-0 select-none', className)}
    />
  );
}

/**
 * Mark + name + byline, stacked. Heads the sign-in, sign-up and
 * password screens.
 */
export function BrandLockup({ className }: { className?: string }) {
  return (
    <div className={cn('flex flex-col items-center gap-2', className)}>
      <BrandMark size={48} />
      <div className="text-center leading-tight">
        <p className="text-lg font-bold tracking-tight text-foreground">
          {BRAND.name}
        </p>
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          {BRAND.byline}
        </p>
      </div>
    </div>
  );
}
