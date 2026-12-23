'use client';

// Creates a ready-made demo user: name + duration in, link + PIN out.
// The PIN is shown once.

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Copy } from 'lucide-react';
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

const DAYS = [1, 7, 30] as const;

export function DemoAccessDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const t = useTranslations('DemoAccess');
  const [name, setName] = useState('');
  const [days, setDays] = useState<number>(7);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ url: string; pin: string } | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch('/api/account/demo-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, days }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(payload.error || t('networkError'));
        return;
      }
      setResult({ url: window.location.origin + payload.path, pin: payload.pin });
      onCreated();
    } catch {
      toast.error(t('networkError'));
    } finally {
      setSubmitting(false);
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyBlocked'));
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setName('');
          setDays(7);
          setResult(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="border-border bg-popover sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{result ? t('readyTitle') : t('createTitle')}</DialogTitle>
          <DialogDescription>
            {result ? t('readyDesc', { days }) : t('createDesc')}
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="space-y-4 py-2">
            {([['linkLabel', result.url], ['pinLabel', result.pin]] as const).map(
              ([label, value]) => (
                <div key={label} className="space-y-2">
                  <Label htmlFor={`demo-${label}`}>{t(label)}</Label>
                  <div className="flex gap-2">
                    <Input
                      id={`demo-${label}`}
                      readOnly
                      value={value}
                      className="font-mono"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <Button type="button" onClick={() => copy(value)}>
                      <Copy className="size-4" />
                      {t('copy')}
                    </Button>
                  </div>
                </div>
              ),
            )}
          </div>
        ) : (
          <form onSubmit={handleCreate} className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="demo-name">{t('nameLabel')}</Label>
              <Input
                id="demo-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="demo-days">{t('daysLabel')}</Label>
              <select
                id="demo-days"
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
                className="h-9 w-full rounded-lg border border-border bg-muted px-3 text-sm text-foreground"
              >
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {t('daysOption', { days: d })}
                  </option>
                ))}
              </select>
            </div>
            <DialogFooter>
              <Button type="submit" disabled={submitting || !name.trim()}>
                {submitting ? t('creating') : t('create')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
