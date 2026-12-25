"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Building2, Check, ChevronsUpDown, Clapperboard, Loader2, Lock, LogOut, User } from "lucide-react";

import { bottomNavItems, NAV_ROW, NavGroup, navItems, NavLabel, SidebarFrame, type NavItem } from "@/components/layout/nav";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { INDUSTRIES } from "@/lib/demo/industries";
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
  const user = cn(NAV_ROW, "w-full pl-2 text-left");
  /** The example is another business: it opens where businesses are chosen. */
  const away = !!demo && !here.startsWith(door);
  const place = (
    <>
      <Building2 aria-hidden data-nav-icon strokeWidth={1.5} className="size-[18px] shrink-0" />
      <span className="min-w-0 flex-1 truncate rail:sr-only">{company ?? tSheet("demo.name")}</span>
    </>
  );

  return (
    <SidebarFrame
      open={open}
      onClose={onClose}
      active={here}
      home={door}
      footer={
        <>
          {demo ? (
            <DropdownMenu>
              <DropdownMenuTrigger title={company} data-nav-item data-demo={away || undefined} className={cn(NAV_ROW, "w-full text-left")}>
                {place}
                {away && <span data-nav-count className="shrink-0 text-xs font-normal rail:sr-only">{tSheet("demo.name")}</span>}
                <ChevronsUpDown aria-hidden className="size-3.5 shrink-0 opacity-60 rail:hidden" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="top" sideOffset={6} className="w-72 max-w-[calc(100vw-2rem)]">
                <DropdownMenuItem render={<Link href={door} onClick={onClose} />}>
                  <span className="flex size-4 shrink-0">{!away && <Check />}</span>
                  <span className="truncate">{company ?? t("lines.dashboard")}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <p className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">{tSheet("demo.hint")}</p>
                {INDUSTRIES.filter(({ id }) => !demo.world || id === demo.world).map(({ id }) => (
                  <DropdownMenuItem key={id} disabled={demo.busy !== null} onClick={() => void demo.open("/dashboard", id)}>
                    <Clapperboard />
                    <span className="truncate">{tDemo(`industries.${id}`)}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            company && <p title={company} className={cn(NAV_ROW, "text-(--ink-2)")}>{place}</p>
          )}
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
        </>
      }
    >
      <ul className="flex flex-col gap-0.5 rail:gap-0">{navItems.map(row)}</ul>
      <ul className="mt-2.5 rail:mt-0">{bottomNavItems.map(row)}</ul>
    </SidebarFrame>
  );
}
