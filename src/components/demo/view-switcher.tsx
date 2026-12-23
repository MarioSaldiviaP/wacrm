'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Building2, Check, Clapperboard, Network, UserRound } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useDemoClient, useDemoView } from '@/hooks/use-demo-mode';
import { cn } from '@/lib/utils';

const VIEWS = [
  { id: 'completa', icon: Network },
  { id: 'real', icon: UserRound },
  { id: 'cliente', icon: Building2 },
] as const;

/** The demo button: the real account, the full demo or a client's demo. */
export function ViewSwitcher() {
  const t = useTranslations('Sidebar.views');
  const [view, setView] = useDemoView();
  const client = useDemoClient();
  const label = (id: typeof view) => (id === 'cliente' && client) || t(id);
  const router = useRouter();
  const pathname = usePathname();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        title={t('title')}
        aria-label={`${t('title')}: ${label(view)}`}
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          view !== 'real'
            ? 'bg-primary text-primary-foreground'
            : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
        )}
      >
        <Clapperboard className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" sideOffset={6} className="min-w-52">
        {VIEWS.map(({ id, icon: Icon }) => (
          <DropdownMenuItem
            key={id}
            title={t(`${id}Hint`)}
            onClick={() => {
              setView(id);
              if (pathname !== '/dashboard') router.push('/dashboard');
            }}
          >
            <Icon className="size-4" />
            <span className="flex-1">{label(id)}</span>
            {view === id && <Check className="size-4 text-primary" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
