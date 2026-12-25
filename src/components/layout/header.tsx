"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/hooks/use-auth";
import { useSheetGuest } from "@/hooks/use-sheet-guest";
import { ChevronRight, LogOut, Menu, MessageSquareCode, Search, Settings as SettingsIcon, User } from "lucide-react";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ModeToggle } from "@/components/layout/mode-toggle";
import { cn } from "@/lib/utils";

const pageTitles: Record<string, string> = {
  "/dashboard": "dashboard",
  "/inbox": "inbox",
  "/calls": "calls",
  "/notifications": "notifications",
  "/contacts": "contacts",
  "/pipelines": "pipelines",
  "/customers": "customers",
  "/service": "service",
  "/broadcasts": "broadcasts",
  "/automations": "automations",
  "/flows": "flows",
  "/agents": "agents",
  "/settings": "settings",
};

function getPageTitleKey(pathname: string): string {
  if (pageTitles[pathname]) return pageTitles[pathname];
  const match = Object.entries(pageTitles).find(([path]) =>
    pathname.startsWith(path),
  );
  return match ? match[1] : "dashboard";
}

/** The bar on top of every page: where you are, a `mark` next to it, and what `children` do. */
export function HeaderFrame({ title, from, mark, onOpenSidebar, className, children }: { title: string; /** What it hangs from. */ from?: ReactNode; mark?: ReactNode; onOpenSidebar?: () => void; className?: string; children: ReactNode }) {
  const t = useTranslations("Header");
  return (
    <header className={cn("flex h-14 shrink-0 items-center justify-between gap-3 px-4 lg:px-8", className)}>
      <div className="flex min-w-0 items-center gap-2">
        {/* Hamburger — mobile only. 44×44 hit target per Apple HIG. */}
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label={t("openMenu")}
          className="flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>
        {from && (
          <span className="flex items-center gap-2 text-[15px] text-muted-foreground max-lg:hidden">
            {from}
            <ChevronRight aria-hidden className="size-3.5 opacity-60" />
          </span>
        )}
        {/* With something next to it, the page says its own name below. */}
        <p className="truncate text-base has-[+*]:sr-only lg:text-[15px]">{title}</p>
        {mark}
      </div>
      <div className="flex items-center gap-1 sm:gap-2">{children}</div>
    </header>
  );
}

/**
 * From lg up the menu says where you are and the page says its name, so
 * the bar is only there when it adds something: the control in the chats,
 * the way back from a report, and whose example a client is looking at.
 */
export const hasBar = (pathname: string, guest: boolean) => guest || pathname.startsWith("/inbox") || pathname.startsWith("/calls/");

interface HeaderProps {
  /** Wired to the shell's drawer state. Used only on mobile — the
   *  hamburger button is hidden on lg+. */
  onOpenSidebar?: () => void;
  /** Opens or closes the control chat. */
  onToggleControl?: () => void;
  controlOpen?: boolean;
  /** Opens the search-and-go menu (also Ctrl+K). */
  onOpenSearch?: () => void;
}

import { useTranslations } from "next-intl";

export function Header({ onOpenSidebar, onToggleControl, controlOpen, onOpenSearch }: HeaderProps) {
  const t = useTranslations("Header");
  const tSearch = useTranslations("CommandMenu");
  const tSheet = useTranslations("Sheet");
  const pathname = usePathname();
  const guest = useSheetGuest();
  const { profile, account, signOut } = useAuth();
  const titleKey = getPageTitleKey(pathname);
  const report = pathname.startsWith("/calls/");

  const initial =
    profile?.full_name?.charAt(0)?.toUpperCase() ??
    profile?.email?.charAt(0)?.toUpperCase() ??
    "U";

  return (
    <HeaderFrame
      title={report ? tSheet("title") : t(titleKey as string)}
      from={report && <Link href="/calls" className="transition-colors hover:text-foreground">{t("calls")}</Link>}
      mark={
        guest &&
        account?.demo_world && (
          <Link href={`${guest.door}#para-avanzar`} title={tSheet("locked")} className="min-w-0 truncate text-sm text-muted-foreground transition-colors hover:text-foreground">
            {tSheet("example")} · {account.name}
          </Link>
        )
      }
      onOpenSidebar={onOpenSidebar}
      className={cn(!hasBar(pathname, Boolean(guest)) && "lg:hidden")}
    >
      {/* From lg up the menu searches and holds the account, and the control is the bar below. */}
      <button
        type="button"
        onClick={onOpenSearch}
        aria-label={tSearch("title")}
        aria-keyshortcuts="Control+K"
        className="pill lg:hidden"
      >
        <Search className="size-4" />
        <span className="hidden md:inline">{tSearch("open")}</span>
      </button>
      <button
        type="button"
        onClick={onToggleControl}
        aria-expanded={controlOpen}
        aria-label={t("control")}
        className={cn("pill", !pathname.startsWith("/inbox") && "lg:hidden")}
      >
        <MessageSquareCode className="size-4" />
        <span className="hidden sm:inline">{t("control")}</span>
      </button>
      <ModeToggle className={cn(!guest && "lg:hidden")} />

      {/* A client's own name is in the menu, as on their panel. */}
      {!guest && <DropdownMenu>
      <DropdownMenuTrigger
        className="flex items-center gap-2 rounded-full px-1 py-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:gap-3 sm:pr-3 lg:hidden"
        aria-label={t("openAccountMenu")}
      >
        <Avatar className="size-8">
          {profile?.avatar_url ? (
            <AvatarImage
              src={profile.avatar_url}
              alt={profile.full_name ?? t("defaultAvatar")}
            />
          ) : null}
          <AvatarFallback className="text-sm font-medium">
            {initial}
          </AvatarFallback>
        </Avatar>
        <span className="hidden text-sm font-medium text-foreground sm:inline">
          {profile?.full_name ?? t("defaultUser")}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className="min-w-56 bg-popover text-popover-foreground ring-border"
      >
        <div className="px-2 py-1.5">
          <p className="truncate text-sm font-medium text-foreground">
            {profile?.full_name ?? t("defaultUser")}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {profile?.email ?? ""}
          </p>
        </div>
        <DropdownMenuSeparator className="bg-border" />
        <DropdownMenuItem
          render={
            <Link
              href="/settings?tab=profile"
              className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
            />
          }
        >
          <User className="size-4" />
          {t("menuProfile")}
        </DropdownMenuItem>
        <DropdownMenuItem
          render={
            <Link
              href="/settings?tab=whatsapp"
              className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
            />
          }
        >
          <SettingsIcon className="size-4" />
          {t("menuSettings")}
        </DropdownMenuItem>
        <DropdownMenuSeparator className="bg-border" />
        <DropdownMenuItem
          onClick={signOut}
          className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
        >
          <LogOut className="size-4" />
          {t("menuSignOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
      </DropdownMenu>}
    </HeaderFrame>
  );
}
