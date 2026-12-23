'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';

import { BrandMark, BrandWordmark } from '@/components/brand/brand-mark';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function PinForm({ slug, name }: { slug: string; name: string }) {
  const t = useTranslations('DemoAccess');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/demo/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, pin }),
      });
      if (res.ok) {
        // Full reload so the middleware sees the new cookies (see login).
        window.location.href = '/dashboard';
        return;
      }
      const payload = await res.json().catch(() => ({}));
      setError(payload.error || t('networkError'));
    } catch {
      setError(t('networkError'));
    }
    setLoading(false);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md border-border bg-card">
        <CardHeader className="items-center text-center">
          {/* No byline: the visitor only needs the product's name. */}
          <div className="mb-3 flex flex-col items-center gap-2">
            <BrandMark size={48} tone="icon" />
            <BrandWordmark className="text-lg font-bold tracking-tight text-foreground" />
          </div>
          <CardTitle className="text-xl text-foreground">{t('greeting', { name })}</CardTitle>
          <CardDescription className="text-muted-foreground">{t('desc')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400"
              >
                {error}
              </div>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="pin" className="text-muted-foreground">
                {t('pinLabel')}
              </Label>
              <Input
                id="pin"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                required
                className="h-12 border-border bg-muted text-center font-mono text-2xl tracking-[0.4em] text-foreground"
              />
            </div>
            <Button type="submit" disabled={loading || pin.length !== 6} className="h-10 w-full">
              {loading ? t('entering') : t('enter')}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
