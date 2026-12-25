'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { BrandMark } from '@/components/brand/brand-mark'
import type { EngineData } from '@/lib/engine/flow'
import { cn } from '@/lib/utils'

export type AgentWork = Pick<EngineData, 'counts' | 'byAgent' | 'pieces'>

/** Without WhatsApp it has nobody to answer. */
export const isAgentOff = (work: AgentWork | null) => !!work?.pieces.some((p) => (p.key === 'agent' || p.key === 'whatsapp') && !p.configured)

/** The brand's mark in its ring of light; off, the ring is hollow. */
export function AgentMark({ off, className }: { off: boolean; className?: string }) {
  return (
    <span className={cn('agent-node flex size-14 shrink-0 items-center justify-center rounded-full', off && 'agent-off', className)}>
      <BrandMark size={28} className={cn('h-1/2 w-auto', off && 'opacity-45')} />
    </span>
  )
}

/**
 * Who attends everybody: the brand's mark where all the lines meet, and
 * how much it has done. Lit while it answers on its own; off, it is hollow.
 */
export function AgentNode({ work, className }: { /** Null while it loads. */ work: AgentWork | null; className?: string }) {
  const t = useTranslations('Engine')
  const off = isAgentOff(work)
  return (
    <Link
      href="/agents"
      title={work ? t('moves', { answered: work.byAgent, followUp: work.counts.followUp, call: work.counts.call }) : undefined}
      className={cn('group/agent rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background focus-visible:outline-none', className)}
    >
      <span className="absolute bottom-full left-1/2 mb-2.5 -translate-x-1/2 text-center text-xs whitespace-nowrap [text-shadow:0_0_3px_var(--background),0_0_8px_var(--background),0_0_12px_var(--background)] max-sm:mb-1">
        <span className="block text-sm font-medium max-sm:text-[10px]">{t('pieces.agent')}</span>
        {work && <span className="block text-(--ink-2) tabular-nums max-sm:sr-only">{off ? t('off') : t('answers', { count: work.byAgent })}</span>}
      </span>
      <AgentMark off={off} className="transition-transform duration-300 ease-(--spring) group-hover/agent:scale-105 max-sm:size-8" />
    </Link>
  )
}
