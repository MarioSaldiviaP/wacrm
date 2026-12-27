'use client'

import { useState, type FormEvent } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { type Profile } from '@/lib/sheets/sheet'
import { cn } from '@/lib/utils'

/** Eight digits or more, however they are written: what the sheet keeps for a phone. */
export const PHONE = '(\\D*\\d){8,}\\D*'

/** Who they are in the system: what is missing is asked, and what we know they can correct. */
export function SheetProfile({ profile, onSave }: { profile: Profile; onSave: (told: Partial<Profile>) => Promise<boolean> }) {
  const t = useTranslations('Sheet')
  const [busy, setBusy] = useState(false)
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const { name, job, phone } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    setBusy(true)
    if (await onSave({ name: name.trim(), job: job.trim(), phone: phone.trim() })) toast.success(t('profile.saved'))
    setBusy(false)
  }
  const field = (key: keyof Profile, label: string, how: React.ComponentProps<typeof Input>) => (
    <label className="min-w-0 text-sm text-muted-foreground">
      {label}
      <Input name={key} defaultValue={profile[key] ?? ''} placeholder={label} maxLength={120} {...how} className={cn('mt-1.5 h-10 text-foreground', how.className)} />
    </label>
  )
  return (
    <div id="perfil" className="border-t border-border px-4 py-5">
      <h3 className="text-base font-semibold">{t('profile.title')}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{t('profile.hint')}</p>
      <form onSubmit={(e) => void save(e)} className="mt-4 grid gap-4 @lg:grid-cols-2 @4xl:grid-cols-[repeat(4,minmax(0,1fr))_auto] @4xl:items-end">
        {field('name', t('entry.name'), { required: true, autoComplete: 'name' })}
        {field('job', t('profile.job'), { autoComplete: 'organization-title' })}
        {field('phone', 'WhatsApp', { type: 'tel', inputMode: 'tel', autoComplete: 'tel', pattern: PHONE, maxLength: 40 })}
        {field('email', t('mail'), { readOnly: true, className: 'opacity-60' })}
        <Button type="submit" disabled={busy} className="h-10 px-4 max-@4xl:justify-self-start">
          {busy && <Loader2 className="size-4 animate-spin" />}
          {t('profile.save')}
        </Button>
      </form>
    </div>
  )
}
