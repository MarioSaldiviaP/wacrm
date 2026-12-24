'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Sparkles, Settings2, BarChart3, Activity } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { AiPlayground } from '@/components/agents/ai-playground';
import { AiUsageCard } from '@/components/agents/ai-usage';
import { AiAgentActivity } from '@/components/agents/ai-agent-activity';
import { AiConfig } from '@/components/settings/ai-config';
import { DemoKnowledge } from '@/components/demo/demo-knowledge';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';
import { Title } from '@/components/layout/title';

type Tab = 'playground' | 'activity' | 'setup' | 'usage';

export default function AgentsPage() {
  const t = useTranslations('Agents');
  const { account, accountRole } = useAuth();
  const canViewUsage = accountRole ? canEditSettings(accountRole) : false;
  const [tab, setTab] = useState<Tab>('playground');
  const [decided, setDecided] = useState(false);
  // Sales-agent mode adds an Activity tab: what the agent did, as the
  // team's to-do list. Hidden while the plain bot is in use — it never
  // has anything to show there.
  const [agentMode, setAgentMode] = useState(false);

  // Land first-time users on Setup, returning users on the Playground.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/ai/config');
        const data = await res.json().catch(() => ({}));
        if (!cancelled) {
          setTab(data?.configured ? 'playground' : 'setup');
          setAgentMode(data?.agent_mode === true);
        }
      } catch {
        if (!cancelled) setTab('setup');
      } finally {
        if (!cancelled) setDecided(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const heading = <Title>{t('title')}</Title>;

  if (account?.demo_world)
    return (
      <div className="space-y-6">
        {heading}
        <DemoKnowledge accountId={account.id} />
      </div>
    );

  return (
    <div>
      {heading}
      <p className="mt-1 text-sm text-muted-foreground">
        {t('description')}
      </p>

      {decided && (
        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as Tab)}
          className="mt-6"
        >
          {/* Four tabs don't fit a phone; let the strip scroll sideways
              rather than clip the last one. */}
          <TabsList className="max-w-full justify-start overflow-x-auto overflow-y-hidden">
            <TabsTrigger value="playground">
              <Sparkles className="mr-1.5 h-4 w-4" /> {t('tabPlayground')}
            </TabsTrigger>
            {agentMode && (
              <TabsTrigger value="activity">
                <Activity className="mr-1.5 h-4 w-4" /> {t('tabActivity')}
              </TabsTrigger>
            )}
            <TabsTrigger value="setup">
              <Settings2 className="mr-1.5 h-4 w-4" /> {t('tabSetup')}
            </TabsTrigger>
            {canViewUsage && (
              <TabsTrigger value="usage">
                <BarChart3 className="mr-1.5 h-4 w-4" /> {t('tabUsage')}
              </TabsTrigger>
            )}
          </TabsList>

          <TabsContent value="playground" className="mt-4">
            <AiPlayground onGoToSetup={() => setTab('setup')} />
          </TabsContent>

          {agentMode && (
            <TabsContent value="activity" className="mt-4">
              <AiAgentActivity />
            </TabsContent>
          )}

          <TabsContent value="setup" className="mt-4">
            <AiConfig onSaved={(saved) => setAgentMode(saved.agentMode)} />
          </TabsContent>

          {canViewUsage && (
            <TabsContent value="usage" className="mt-4">
              <AiUsageCard />
            </TabsContent>
          )}
        </Tabs>
      )}
    </div>
  );
}
