"use client";

import Link from "next/link";
import { useEffect, useRef, useSyncExternalStore, type ReactNode, type SyntheticEvent } from "react";
import { useTranslations } from "next-intl";
import {
  Bell,
  Bot,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  Handshake,
  HeartHandshake,
  LayoutDashboard,
  MessageSquare,
  Phone,
  Radio,
  Search,
  Settings,
  Users,
  Workflow,
  X,
  Zap,
} from "lucide-react";

import { BrandMark, BrandWordmark } from "@/components/brand/brand-mark";
import { MENU_STORAGE_KEY } from "@/lib/themes";
import { cn } from "@/lib/utils";

export interface NavItem {
  href: string;
  labelKey: string;
  icon: typeof LayoutDashboard;
  /**
   * When true, the nav row renders a small "Beta" chip after the label.
   * Purely informational — doesn't affect routing or access.
   */
  beta?: boolean;
  /** Opens a group of the menu with this heading. */
  opens?: "sell" | "care" | "tools";
}

export const navItems: NavItem[] = [
  { href: "/dashboard", labelKey: "dashboard", icon: LayoutDashboard },
  { href: "/inbox", labelKey: "inbox", icon: MessageSquare },
  // Turning people into customers.
  { href: "/pipelines", labelKey: "pipelines", icon: GitBranch, opens: "sell" },
  { href: "/broadcasts", labelKey: "broadcasts", icon: Radio },
  { href: "/calls", labelKey: "calls", icon: Phone },
  // Looking after them.
  { href: "/customers", labelKey: "customers", icon: Handshake, opens: "care" },
  { href: "/service", labelKey: "service", icon: HeartHandshake },
  { href: "/contacts", labelKey: "contacts", icon: Users, opens: "tools" },
  { href: "/automations", labelKey: "automations", icon: Zap },
  { href: "/agents", labelKey: "aiAgents", icon: Bot },
];

/** Pages reached from another one: the dashboard and the automations. */
export const innerNavItems: NavItem[] = [
  { href: "/notifications", labelKey: "notifications", icon: Bell },
  { href: "/flows", labelKey: "flows", icon: Workflow },
];

export const bottomNavItems: NavItem[] = [
  { href: "/settings", labelKey: "settings", icon: Settings },
];

/** A row of the menu, whatever it does when it is pressed. */
export const NAV_ROW =
  // Taller on mobile so fingers can hit the row reliably (≥44px).
  // On desktop the thirteen rows share the height there is.
  "relative flex min-h-11 items-center gap-3 rounded-xl px-3 py-0.5 text-sm outline-none data-[active=true]:font-medium lg:min-h-[clamp(2.25rem,(100dvh-18rem)/13,2.75rem)] rail:mx-auto rail:my-px rail:h-[clamp(2.25rem,(100dvh-13rem)/13,2.75rem)] rail:min-h-0 rail:w-11 rail:justify-center rail:rounded-lg rail:p-0";

/** The heading of the group a row opens, when it opens one. */
export function NavGroup({ item }: { item: NavItem }) {
  const t = useTranslations("Sidebar");
  if (!item.opens) return null;
  return <p data-nav-group className="px-3 pt-3.5 pb-1 text-xs rail:hidden">{t(`groups.${item.opens}`)}</p>;
}

/** What a row of the menu says: its name, on one line. `children` go at its end. */
export function NavLabel({ item, children }: { item: NavItem; children?: ReactNode }) {
  const t = useTranslations("Sidebar");
  return (
    <>
      <item.icon aria-hidden data-nav-icon strokeWidth={1.5} className="size-[18px] shrink-0" />
      <span data-nav-text className="min-w-0 flex-1 truncate rail:sr-only">{t(item.labelKey as string)}</span>
      {item.beta && (
        <span aria-label={t("beta")} className="rounded-full border border-border px-1.5 py-0.5 text-[9px] uppercase rail:hidden">
          {t("beta")}
        </span>
      )}
      {children}
    </>
  );
}

// ---- Folded or open ----------------------------------------------
// It lives on <html data-menu>, set before the first paint (layout.tsx).

const isFolded = () => document.documentElement.dataset.menu === "rail";
function fold(folded: boolean) {
  document.documentElement.dataset.menu = folded ? "rail" : "open";
  localStorage.setItem(MENU_STORAGE_KEY, folded ? "rail" : "open");
}
function onFold(changed: () => void) {
  const watch = new MutationObserver(changed);
  watch.observe(document.documentElement, { attributeFilter: ["data-menu"] });
  return () => watch.disconnect();
}

/**
 * The side menu: a wide column from lg up, that folds to its icons only
 * when somebody asks for it, and a drawer below. One light slides to the row under the pointer; the row you are
 * in (`data-active`) keeps its own.
 */
export function SidebarFrame({
  open,
  onClose,
  onSearch,
  active,
  home,
  company,
  footer,
  children,
}: {
  /** Controlled on mobile by the header's hamburger button. Ignored on lg+. */
  open: boolean;
  onClose?: () => void;
  /** Opens the search-and-go menu (also Ctrl+K). */
  onSearch?: () => void;
  /** Changes when another page is open. */
  active: string;
  /** Where the logo leads. */
  home: string;
  /** Whose place this is: it heads the menu, and our brand signs at its foot. */
  company?: string;
  footer: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations("Sidebar");
  const tSearch = useTranslations("CommandMenu");
  const folded = useSyncExternalStore(onFold, isFolded, () => false);
  const foldLabel = `${t(folded ? "openMenu" : "closeMenu")} (Ctrl + B)`;

  const lightRef = useRef<HTMLSpanElement>(null);
  const rest = () => lightRef.current?.style.setProperty("opacity", "0");
  const glide = (e: SyntheticEvent<HTMLElement>) => {
    const row = (e.target as Element).closest<HTMLElement>("[data-nav-item]");
    const light = lightRef.current;
    if (!row || !light) return rest();
    const at = row.getBoundingClientRect();
    const menu = e.currentTarget.getBoundingClientRect();
    // It is already there when you come in; from then on it slides.
    light.style.transitionProperty = light.style.opacity === "1" ? "" : "opacity";
    Object.assign(light.style, {
      opacity: "1",
      width: `${at.width}px`,
      height: `${at.height}px`,
      transform: `translate(${at.left - menu.left}px, ${at.top - menu.top}px)`,
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.code !== "KeyB") return;
      e.preventDefault();
      if (!e.repeat) fold(!isFolded());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Close the drawer when route changes — users opened it to navigate,
  // so once they pick a destination the drawer should get out of the way.
  useEffect(() => {
    onClose?.();
    // Only the page drives this — onClose identity doesn't need to re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // Lock body scroll and allow Escape to close while the drawer is open on
  // mobile. No-ops on desktop because the sidebar isn't positioned there.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  return (
    <>
      {/* The first thing the keyboard finds: past thirteen links, the page. */}
      <a href="#page" className="fixed top-3 left-3 z-50 rounded-full bg-foreground px-4 py-2 text-sm text-background not-focus-visible:sr-only">
        {t("skip")}
      </a>
      {/* Backdrop — only exists on mobile and only when open. Clicking
          it closes the drawer. Hidden from lg+ since the sidebar is
          part of the main flex row there. */}
      <button
        type="button"
        aria-label={t("closeMenu")}
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-background/70 backdrop-blur-sm transition-opacity lg:hidden",
          open
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0",
        )}
      />

      <aside
        data-nav
        aria-label={t("primaryNav")}
        onPointerOver={glide}
        onPointerLeave={rest}
        onFocus={(e) => (e.target as Element).matches(":focus-visible") && glide(e)}
        onBlur={rest}
        className={cn(
          // Mobile: fixed drawer that slides in from the left.
          "fixed inset-y-0 left-0 z-40 flex h-full w-77 max-w-[88vw] flex-col border-r border-border",
          "transition-transform duration-200 ease-out",
          open ? "translate-x-0" : "-translate-x-full",
          // Desktop: always visible, open or folded.
          "lg:relative lg:z-10 lg:w-[clamp(15rem,23vw,18rem)] lg:shrink-0 lg:translate-x-0 lg:transition-[width] rail:w-20",
        )}
      >
        <span ref={lightRef} data-nav-light aria-hidden className="pointer-events-none absolute top-0 left-0 -z-10 rounded-xl opacity-0 rail:rounded-lg" />

        <div className="group/mark relative flex h-14 shrink-0 items-center justify-between gap-2 pr-3 pl-5.5 rail:justify-center rail:px-0">
          <Link href={home} className="flex min-w-0 items-center gap-3">
            {company ? (
              <>
                <span aria-hidden className="-mr-1 flex size-6 shrink-0 items-center justify-center rounded-lg bg-foreground text-sm font-semibold text-background">
                  {company.charAt(0).toUpperCase()}
                </span>
                <span title={company} className="truncate text-[17px] font-medium tracking-[-0.01em] text-foreground rail:sr-only">{company}</span>
              </>
            ) : (
              <>
                <BrandMark size={22} />
                <BrandWordmark className="truncate text-[17px] font-medium tracking-[-0.01em] text-foreground rail:hidden" />
              </>
            )}
          </Link>
          <button
            type="button"
            onClick={() => fold(!folded)}
            aria-expanded={!folded}
            aria-label={foldLabel}
            title={foldLabel}
            // Folded, the mark itself opens the menu.
            className="hidden h-9 w-9 items-center justify-center rounded-full text-muted-foreground opacity-40 transition-opacity group-hover/mark:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:flex rail:absolute rail:inset-x-3 rail:inset-y-1.5 rail:h-auto rail:w-auto rail:justify-end rail:opacity-0"
          >
            {folded ? <ChevronRight className="size-3.5" /> : <ChevronLeft className="size-4" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("closeMenu")}
            className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav onScroll={rest} className="flex flex-1 flex-col overflow-x-hidden overflow-y-auto px-3 [scrollbar-width:none]">
          <div className="rail:my-auto">
            {onSearch && (
              <button
                type="button"
                onClick={onSearch}
                aria-keyshortcuts="Control+K"
                data-nav-item
                data-nav-search
                className={cn(NAV_ROW, "my-2 w-full rounded-full text-[13px] lg:min-h-9")}
              >
                <Search aria-hidden data-nav-icon strokeWidth={1.5} className="size-[18px] shrink-0" />
                <span className="flex-1 text-left rail:sr-only">{tSearch("open")}</span>
                <kbd className="text-[11px] text-(--ink-2) rail:hidden">Ctrl K</kbd>
              </button>
            )}
            {children}
          </div>
        </nav>

        <div className="shrink-0 px-3 pt-2 pb-3">
          {footer}
          {company && (
            <p className="flex items-center gap-2 px-3 pt-2 text-xs text-muted-foreground rail:justify-center rail:px-0">
              <BrandMark size={14} />
              <BrandWordmark className="truncate rail:sr-only" />
            </p>
          )}
        </div>
      </aside>
    </>
  );
}
