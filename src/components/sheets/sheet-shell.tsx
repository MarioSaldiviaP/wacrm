"use client";

import { useCallback, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Building2, Lock, LogOut, User } from "lucide-react";

import { initialsOf } from "@/components/dashboard/initials";
import { HeaderFrame } from "@/components/layout/header";
import { ModeToggle } from "@/components/layout/mode-toggle";
import { bottomNavItems, NAV_ROW, NavGroup, navItems, NavLabel, SidebarFrame, type NavItem } from "@/components/layout/nav";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { DemoButton, type SheetDemo } from "./sheet-demo";

/** Keys and settings: a made-up business has none to show. */
const DEMO_HAS_NOTHING = ["/agents", "/settings"];

/**
 * The CRM as a client first meets it: the same menu and the same bar,
 * with the call open and the rest waiting for their project. When the
 * account is theirs nothing moves from its place; it only unlocks.
 */
export function SheetShell({
  company,
  person,
  demo,
  onLeave,
  actions,
  children,
}: {
  company?: string;
  /** Who is in. Without somebody the menu waits for them. */
  person?: { name: string; email: string };
  /** Opens the rest of the menu with a made-up business in it. */
  demo?: SheetDemo;
  onLeave?: () => void;
  /** In the bar, before the light and dark button. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations("Sidebar");
  const tSheet = useTranslations("Sheet");
  const here = usePathname();
  const [menu, setMenu] = useState(false);
  const close = useCallback(() => setMenu(false), []);

  const row = (item: NavItem) => (
    <li key={item.href} className="[&>p]:text-foreground/45">
      <NavGroup item={item} />
      {item.href === "/calls" ? (
        <Link href={here} onClick={close} data-nav-item data-active="true" aria-current="page" className={NAV_ROW}>
          <NavLabel item={item} />
        </Link>
      ) : (
        <details name="locked" className="group">
          <summary
            data-nav-item
            className={cn(
              NAV_ROW,
              // As faded as what isn't running yet on the sheet; whoever comes near it reads it whole.
              "text-foreground opacity-45 transition group-open:opacity-100 hover:opacity-100 focus-visible:opacity-100",
              "cursor-pointer list-none [&::-webkit-details-marker]:hidden",
            )}
          >
            <NavLabel item={item}>
              <Lock aria-hidden className="size-3 opacity-45 rail:hidden" />
            </NavLabel>
          </summary>
          <div className="rise pr-3 pb-2 pl-9 rail:hidden text-xs text-muted-foreground">
            <p>
              {t(`lines.${item.labelKey}` as string)}. {tSheet("locked")}
            </p>
            {demo && !DEMO_HAS_NOTHING.includes(item.href) && (
              <DemoButton
                demo={demo}
                to={item.href}
                className="mt-1.5 flex items-center gap-1.5 rounded font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&>svg]:size-3.5"
              >
                {tSheet("demo.here")}
              </DemoButton>
            )}
          </div>
        </details>
      )}
    </li>
  );

  return (
    <div data-app-shell className="flex h-dvh overflow-hidden bg-background">
      <SidebarFrame
        open={menu}
        onClose={close}
        active="/calls"
        home={here}
        footer={
          <>
            {demo && (
              <DemoButton
                demo={demo}
                to="/dashboard"
                className="pill mb-2 h-9 w-full px-3 text-sm font-medium [&>svg]:size-4"
              >
                {tSheet("demo.name")}
              </DemoButton>
            )}
            {company && (
              <div className="mb-2 flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
                <Building2 className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0">
                  <span className="block truncate text-[10px] font-medium tracking-wider text-muted-foreground uppercase">{t("accounts.label")}</span>
                  <span className="block truncate text-sm font-medium" title={company}>{company}</span>
                </span>
              </div>
            )}
            <div className="flex items-center gap-1">
              <div className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2">
                <Avatar className="size-8 shrink-0">
                  <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
                    {person ? person.name.charAt(0).toUpperCase() : <User className="size-4" />}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{person?.name ?? tSheet("nobody")}</p>
                  {person && <p className="truncate text-xs text-muted-foreground">{person.email}</p>}
                </div>
              </div>
              {onLeave && (
                <button
                  type="button"
                  onClick={onLeave}
                  title={t("menuSignOut")}
                  className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <LogOut className="size-4" />
                  <span className="sr-only">{t("menuSignOut")}</span>
                </button>
              )}
            </div>
          </>
        }
      >
        <ul className="flex flex-col gap-0.5 rail:gap-0">{navItems.map(row)}</ul>
        <ul className="mt-2.5 rail:mt-0">{bottomNavItems.map(row)}</ul>
      </SidebarFrame>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <HeaderFrame title={t("calls")} onOpenSidebar={() => setMenu(true)}>
          {actions}
          <ModeToggle />
          {person && (
            <span className="flex items-center gap-3 px-1">
              <Avatar className="size-8">
                <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">{initialsOf(person.name).charAt(0)}</AvatarFallback>
              </Avatar>
              <span className="hidden text-sm font-medium sm:inline">{person.name.split(" ")[0]}</span>
            </span>
          )}
        </HeaderFrame>
        <main className="page-enter relative flex-1 overflow-y-auto p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
