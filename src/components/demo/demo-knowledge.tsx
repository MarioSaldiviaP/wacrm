'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'

import { createClient } from '@/lib/supabase/client'

/** What the assistant of a demo goes by. A demo has no keys nor switches to set. */
export function DemoKnowledge({ accountId }: { accountId: string }) {
  const t = useTranslations('Engine')
  const [docs, setDocs] = useState<{ id: string; title: string; content: string }[]>([])
  useEffect(() => {
    void createClient()
      .from('ai_knowledge_documents')
      .select('id, title, content')
      .eq('account_id', accountId)
      .then(({ data }) => setDocs(data ?? []))
  }, [accountId])
  return (
    <section className="rounded-xl bg-card p-4 sm:px-5">
      <h2 className="text-base font-medium">{t('pieces.knowledge')}</h2>
      <dl className="mt-3 grid gap-x-12 gap-y-6 text-sm sm:grid-cols-3">
        {docs.map((doc) => (
          <div key={doc.id}>
            <dt>{doc.title}</dt>
            <dd className="mt-1 text-(--ink-2)">{doc.content}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
