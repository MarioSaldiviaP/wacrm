'use client'

import { useRef, useState } from 'react'
import { FileSpreadsheet } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/hooks/use-auth'
import { readPortfolio, savePortfolio } from '@/lib/clients/care'
import { createClient } from '@/lib/supabase/client'

/** Brings the customers a company already has, from the sheet they use today. */
export function PortfolioImport({ onImported }: { onImported: () => void }) {
  const t = useTranslations('Care')
  const { accountId, user, canSendMessages } = useAuth()
  const input = useRef<HTMLInputElement>(null)
  const [sheet, setSheet] = useState<ReturnType<typeof readPortfolio> | null>(null)
  const [saving, setSaving] = useState(false)
  if (!canSendMessages) return null

  const save = async () => {
    if (!sheet || !accountId || !user) return
    setSaving(true)
    try {
      await savePortfolio(createClient(), accountId, user.id, sheet.rows)
      toast.success(t('sheet.done', { count: sheet.rows.length }))
      setSheet(null)
      onImported()
    } catch (err) {
      console.error('[portfolio]', err)
      toast.error(t('failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        aria-label={t('sheet.open')}
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) setSheet(readPortfolio(await file.text()))
        }}
      />
      <Button variant="outline" onClick={() => input.current?.click()} title={t('sheet.hint')}><FileSpreadsheet />{t('sheet.open')}</Button>
      <Dialog open={!!sheet} onOpenChange={(open) => !open && setSheet(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogTitle>{t('sheet.open')}</DialogTitle>
          <DialogDescription>
            {sheet?.rows.length ? t('sheet.found', { count: sheet.rows.length }) : t('sheet.none')}
          </DialogDescription>
          {sheet && sheet.rows.length > 0 && (
            <ul className="divide-y divide-border rounded-lg text-sm ring-1 ring-foreground/10">
              {sheet.rows.slice(0, 4).map((r) => (
                <li key={r.phone} className="flex justify-between gap-3 px-3 py-2">
                  <span className="truncate font-medium">{r.company ?? r.name ?? r.phone}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">{[r.care.seller, r.care.last_order_at].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          )}
          {!!sheet?.skipped && <p className="text-sm text-status-warning">{t('sheet.skipped', { count: sheet.skipped })}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setSheet(null)}>{t('cancel')}</Button>
            {!!sheet?.rows.length && <Button onClick={() => void save()} disabled={saving}>{t('sheet.save')}</Button>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
