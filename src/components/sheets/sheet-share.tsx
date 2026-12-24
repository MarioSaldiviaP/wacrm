'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Copy, Mail, MessageCircle, Send } from 'lucide-react'
import { toast } from 'sonner'

import { Button, buttonVariants } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

/**
 * Passing the sheet on. Whoever opens it leaves their email first, and
 * the recording only goes along when the person sharing says so.
 */
export function SheetShare({
  slug,
  company,
  links,
  onShared,
}: {
  slug: string
  company: string
  /** Their own link, with the recording and without it. */
  links: { plain: string; audio: string | null }
  onShared: () => void
}) {
  const t = useTranslations('Sheet.share')
  const [audio, setAudio] = useState(true)
  const link = () => `${location.origin}/r/${slug}?via=${(audio && links.audio) || links.plain}`
  // Made when they are pressed: the address is the browser's.
  const go = (to: (text: string) => string) => (e: { currentTarget: HTMLAnchorElement }) => {
    e.currentTarget.href = to(`${t('text', { company })} ${link()}`)
    onShared()
  }
  const way = cn(buttonVariants({ variant: 'outline' }), 'h-11 justify-start gap-3 px-3 text-sm')

  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" className="h-9 px-2.5" />}>
        <Send className="size-4 text-primary" />
        <span className="hidden sm:inline">{t('button')}</span>
        <span className="sr-only sm:hidden">{t('button')}</span>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('hint')}</DialogDescription>
        </DialogHeader>
        {links.audio && (
          <label className="flex cursor-pointer items-center gap-2.5 text-sm">
            <Checkbox checked={audio} onCheckedChange={(on) => setAudio(on === true)} />
            {t('audio')}
          </label>
        )}
        <div className="grid gap-2">
          <a href="#" target="_blank" rel="noreferrer" className={way} onClick={go((text) => `https://wa.me/?text=${encodeURIComponent(text)}`)}>
            <MessageCircle className="size-4 text-primary" />
            WhatsApp
          </a>
          <a href="#" className={way} onClick={go((text) => `mailto:?subject=${encodeURIComponent(t('subject', { company }))}&body=${encodeURIComponent(text)}`)}>
            <Mail className="size-4 text-primary" />
            {t('mail')}
          </a>
          <Button
            variant="outline"
            className="h-11 justify-start gap-3 px-3 text-sm"
            onClick={() =>
              navigator.clipboard.writeText(link()).then(
                () => {
                  toast.success(t('copied'))
                  onShared()
                },
                () => toast.error(t('copyFailed')),
              )
            }
          >
            <Copy className="size-4 text-primary" />
            {t('copy')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
