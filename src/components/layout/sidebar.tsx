"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { usePolled } from "@/hooks/use-polled";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import {
  Crown,
  LogOut,
  Settings,
  Shield,
  User,
  UserCog,
  UsersRound,
} from "lucide-react";
import type { AccountRole } from "@/lib/auth/roles";
import { browserTimeZone } from "@/lib/dashboard/overview";
import { AccountSwitcher } from "@/components/layout/account-switcher";
import { DemoMenu } from "@/components/demo/demo-menu";
import { bottomNavItems, NAV_ROW, NavGroup, navItems, NavLabel, SidebarFrame, type NavItem } from "@/components/layout/nav";

// Per-role chip metadata used in the sidebar's account strip + the
// Members tab roster. Keeping this near both consumers in a single
// place avoids drift between the two surfaces — when a designer
// wants to recolour "agent" rows, this is the one diff.
const ROLE_CHIP: Record<
  AccountRole,
  { icon: typeof Crown; labelKey: string; className: string }
> = {
  owner: {
    icon: Crown,
    labelKey: "roleOwner",
    // Amber: scarce, immutable, "the boss" — gets visual emphasis.
    className:
      "border-amber-500/40 bg-amber-500/10 text-amber-300",
  },
  admin: {
    icon: Shield,
    labelKey: "roleAdmin",
    // Primary-tinted: significant but not as scarce as owner.
    className:
      "border-primary/40 bg-primary/10 text-primary",
  },
  agent: {
    icon: UserCog,
    labelKey: "roleAgent",
    // Neutral slate: the operational default.
    className:
      "border-border bg-muted text-foreground",
  },
  viewer: {
    icon: User,
    labelKey: "roleViewer",
    // Muted slate: read-only role; visually quieter than agent.
    className:
      "border-border bg-card text-muted-foreground",
  },
};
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

interface SidebarProps {
  /** Controlled on mobile by the Header's hamburger button. Ignored on lg+. */
  open?: boolean;
  onClose?: () => void;
  /** Opens the search-and-go menu (also Ctrl+K). */
  onSearch?: () => void;
}

import { useTranslations } from "next-intl";

export function Sidebar({ open = false, onClose, onSearch }: SidebarProps) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, profileLoading, account, accountRole, signOut } = useAuth();
  const totalUnread = useTotalUnread();
  const unreadNotifications = useUnreadNotifications();
  const { data: waiting } = usePolled<Record<string, number>>(account ? `/api/menu?tz=${encodeURIComponent(browserTimeZone())}` : null, 60_000);
  // Only surface the account-name strip when it actually carries
  // information. A solo user's personal account is named after them
  // (the 017 signup trigger seeds it from `full_name`), so showing it
  // here would just duplicate the user name in the footer below. Once
  // the account is renamed or the user joins a shared account, the
  // name diverges and the strip becomes meaningful — that's the signal
  // we gate on. Wait for the profile fetch to settle first, otherwise
  // the strip flashes in once the row resolves (a layout jump).
  const showAccountStrip =
    !profileLoading &&
    !!account?.name &&
    account.name !== profile?.full_name;

  const row = (item: NavItem, index?: number) => {
    const isActive = pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(item.href));
    // Notices are read on the dashboard, and unread chats in the inbox.
    const [count, countLabel] =
      item.href === "/dashboard"
        ? [unreadNotifications, "unreadNotifications"]
        : item.href === "/inbox"
          ? [totalUnread, "unreadConversations"]
          : [waiting?.[item.labelKey] ?? 0, `waiting.${item.labelKey}`];
    const said = count > 0 && t(countLabel, { count });
    const keys = index !== undefined && index < 10 && `Alt+${(index + 1) % 10}`;
    return (
      <li key={item.href}>
        <NavGroup item={item} />
        <Link
          href={item.href}
          title={[said, keys].filter(Boolean).join(" · ") || undefined}
          data-nav-item
          data-active={isActive}
          // Folded there are no figures: a point of light says somebody waits.
          data-live={item.href === "/inbox" && count > 0 && !isActive ? "" : undefined}
          aria-current={isActive ? "page" : undefined}
          className={NAV_ROW}
        >
          <NavLabel item={item}>
            {said && (
              <span data-nav-count aria-label={said} className="shrink-0 font-mono text-[11px] font-normal tabular-nums rail:sr-only">
                {count > 99 ? "99+" : count}
              </span>
            )}
          </NavLabel>
        </Link>
      </li>
    );
  };

  return (
    <SidebarFrame
      open={open}
      onClose={onClose}
      onSearch={onSearch}
      active={pathname}
      home="/dashboard"
      footer={
        <>
          {/* Account name display — surfaced only when the account
              name differs from the user's own name (see
              `showAccountStrip`). For a default solo account the two
              match, so we hide it to avoid duplicating the user name
              below; for renamed or shared accounts it tells the user
              which account they're acting in. */}
          {accountRole === "owner" ? (
            // Owners can run several business accounts: the strip
            // becomes the switcher (current account, the others with
            // what's waiting in each, and "new account").
            <AccountSwitcher />
          ) : showAccountStrip && account?.name ? (
            <div className="mb-2 flex items-center gap-2 px-3 text-xs text-muted-foreground rail:hidden">
              <UsersRound className="size-3.5 shrink-0" />
              {/* `title=` exposes the full name on hover when it
                  gets truncated (long account names + narrow
                  sidebars). Cheap a11y win. */}
              <span className="truncate" title={account.name}>
                {account.name}
              </span>
              {accountRole ? (
                // Always render the chip — owners used to be
                // invisible here, which made them indistinguishable
                // from admins at a glance. Now everyone sees their
                // role (with a colour cue) regardless of tier.
                (() => {
                  const meta = ROLE_CHIP[accountRole];
                  const Icon = meta.icon;
                  return (
                    <span
                      className={`ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider ${meta.className}`}
                    >
                      <Icon className="size-3" />
                      {t(meta.labelKey as string)}
                    </span>
                  );
                })()
              ) : null}
            </div>
          ) : null}
          <div className="flex items-center gap-1 rail:flex-col-reverse">
            <DropdownMenu>
              <DropdownMenuTrigger data-nav-item className={cn(NAV_ROW, "min-w-0 flex-1 pl-2 text-left rail:flex-none")}>
                <Avatar className="size-7 shrink-0">
                  {profile?.avatar_url ? (
                    <AvatarImage
                      src={profile.avatar_url}
                      alt={profile.full_name ?? t("defaultAvatar")}
                    />
                  ) : null}
                  <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
                    {profile?.full_name?.charAt(0)?.toUpperCase() ??
                      profile?.email?.charAt(0)?.toUpperCase() ??
                      "U"}
                  </AvatarFallback>
                </Avatar>
                <span className="min-w-0 flex-1 truncate rail:sr-only">{profile?.full_name ?? t("defaultUser")}</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                side="top"
                sideOffset={6}
                className="min-w-56 bg-popover text-popover-foreground ring-border"
              >
                <p className="truncate px-2 py-1.5 text-xs text-muted-foreground">{profile?.email ?? ""}</p>
                <DropdownMenuItem
                  render={
                    <Link
                      href="/settings?tab=profile"
                      onClick={onClose}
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
                      onClick={onClose}
                      className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                    />
                  }
                >
                  <Settings className="size-4" />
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
            </DropdownMenu>
            <DemoMenu />
          </div>
        </>
      }
    >
      <ul className="flex flex-col gap-0.5 rail:gap-0">{navItems.map(row)}</ul>
      <ul className="mt-2.5 rail:mt-0">{bottomNavItems.map((item) => row(item))}</ul>
    </SidebarFrame>
  );
}
