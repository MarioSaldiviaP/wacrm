"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Building2, Clapperboard, Loader2, Lock, LogOut, User } from "lucide-react";

import { bottomNavItems, NAV_ROW, NavGroup, navItems, NavLabel, SidebarFrame, type NavItem } from "@/components/layout/nav";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { DemoButton, type SheetDemo } from "./sheet-demo";

/** Keys and settings: a made-up business has none to show. */
const NOTHING_TO_SHOW = ["/agents", "/settings"];

/** What isn't running yet: whoever comes near it reads it whole. */
const WAITING = "text-foreground opacity-45 transition hover:opacity-100 focus-visible:opacity-100";

/**
 * The menu of a client whose project hasn't started: the same one the
 * system has, on every page they open. The dashboard is theirs, with
 * what their call left; the rest opens with an example inside, and its
 * lock says so. On the day it starts nothing moves from its place.
 */
export function SheetMenu({
  open,
  onClose,
  door,
  company,
  person,
  demo,
  onBack,
}: {
  open: boolean;
  onClose: () => void;
  /** Their dashboard. */
  door: string;
  company?: string;
  /** Who is in. Without somebody the menu waits for them. */
  person?: { name: string; email: string };
  /** Opens the rest of the menu. */
  demo?: SheetDemo;
  /** For somebody who has an account of their own to go back to. */
  onBack?: () => void;
}) {
  const t = useTranslations("Sidebar");
  const tSheet = useTranslations("Sheet");
  const tDemo = useTranslations("Demo");
  const here = usePathname();
  const leave = () => void fetch(`/api${door}/enter`, { method: "DELETE" }).finally(() => window.location.assign(door));

  const lock = (busy: boolean) =>
    busy ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <Lock aria-hidden className="size-3 opacity-45 rail:hidden" />;

  const row = (item: NavItem) => {
    const line = `${t(`lines.${item.labelKey}` as string)}. ${tSheet("locked")}`;
    const active = here.startsWith(item.href);
    let link: ReactNode;
    if (item.href === "/dashboard") {
      const home = active || here === door;
      link = (
        <Link href={door} onClick={onClose} data-nav-item data-active={home} aria-current={home ? "page" : undefined} className={NAV_ROW}>
          <NavLabel item={item} />
        </Link>
      );
    } else if (demo && !NOTHING_TO_SHOW.includes(item.href)) {
      link = (
        <DemoButton demo={demo} to={item.href} title={line} data-nav-item data-active={active} className={cn(NAV_ROW, "w-full text-left", !active && demo.busy !== item.href && WAITING)}>
          {(busy) => <NavLabel item={item}>{lock(busy)}</NavLabel>}
        </DemoButton>
      );
    } else {
      link = (
        <details name="locked" className="group">
          <summary data-nav-item className={cn(NAV_ROW, WAITING, "cursor-pointer list-none group-open:opacity-100 [&::-webkit-details-marker]:hidden")}>
            <NavLabel item={item}>{lock(false)}</NavLabel>
          </summary>
          <p className="rise pr-3 pb-2 pl-9 text-xs text-muted-foreground rail:hidden">{line}</p>
        </details>
      );
    }
    return (
      <li key={item.href} className="[&>p]:text-foreground/45">
        <NavGroup item={item} />
        {link}
      </li>
    );
  };

  const face = (
    <>
      <Avatar className="size-7 shrink-0">
        <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
          {person ? person.name.charAt(0).toUpperCase() : <User className="size-4" />}
        </AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1 truncate rail:sr-only">{person?.name ?? tSheet("nobody")}</span>
    </>
  );
  const user = cn(NAV_ROW, "min-w-0 flex-1 pl-2 text-left rail:flex-none");

  return (
    <SidebarFrame
      open={open}
      onClose={onClose}
      active={here}
      home={door}
      footer={
        <>
          {company && (
            <p title={company} className={cn(NAV_ROW, "text-(--ink-2)")}>
              <Building2 aria-hidden strokeWidth={1.5} className="size-[18px] shrink-0" />
              <span className="min-w-0 flex-1 truncate rail:sr-only">{company}</span>
            </p>
          )}
          <div className="flex items-center gap-1 rail:flex-col-reverse">
            {person ? (
              <DropdownMenu>
                <DropdownMenuTrigger data-nav-item className={user}>{face}</DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top" sideOffset={6} className="min-w-56">
                  <p className="truncate px-2 py-1.5 text-xs text-muted-foreground">{person.email}</p>
                  <DropdownMenuItem render={<Link href={`${door}#perfil`} onClick={onClose} />}>
                    <User className="size-4" />
                    {t("menuProfile")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={onBack ?? leave}>
                    <LogOut className="size-4" />
                    {onBack ? tDemo("back") : t("menuSignOut")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <p className={cn(user, "text-(--ink-2)")}>{face}</p>
            )}
            {demo && (
              <DemoButton
                demo={demo}
                to="/dashboard"
                data-on={here === "/dashboard" ? "" : undefined}
                className="pill h-9 shrink-0 gap-1.5 px-3 text-[13px] rail:h-11 rail:w-11 rail:justify-center rail:px-0"
              >
                {(busy) => (
                  <>
                    {busy ? <Loader2 className="size-4 animate-spin" /> : <Clapperboard strokeWidth={1.5} className="size-4" />}
                    <span className="rail:sr-only">{tSheet("demo.name")}</span>
                  </>
                )}
              </DemoButton>
            )}
          </div>
        </>
      }
    >
      <ul className="flex flex-col gap-0.5 rail:gap-0">{navItems.map(row)}</ul>
      <ul className="mt-2.5 rail:mt-0">{bottomNavItems.map(row)}</ul>
    </SidebarFrame>
  );
}
