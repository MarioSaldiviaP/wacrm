'use client'

import { useEffect, useState } from 'react'
import { BookOpen } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { createClient } from '@/lib/supabase/client'

/** What the assistant of a demo goes by. A demo has no keys nor switches to set. */
export function DemoKnowledge({ accountId }: { accountId: string }) {
  const t = useTranslations('Settings.aiKnowledge')
  const [docs, setDocs] = useState<{ id: string; title: string; content: string }[]>([])
  useEffect(() => {
    void createClient()
      .from('ai_knowledge_documents')
      .select('id, title, content')
      .eq('account_id', accountId)
      .then(({ data }) => setDocs(data ?? []))
  }, [accountId])
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <BookOpen className="size-4 text-primary" /> {t('title')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-3">
          {docs.map((doc) => (
            <div key={doc.id}>
              <dt className="font-medium">{doc.title}</dt>
              <dd className="mt-1 text-muted-foreground">{doc.content}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  )
}
