"use client";

import { useCallback, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { HeaderFrame } from "@/components/layout/header";
import { ModeToggle } from "@/components/layout/mode-toggle";
import type { SheetDemo } from "./sheet-demo";
import { SheetMenu } from "./sheet-menu";

/** The system as its client first meets it: their dashboard, with what the call left. */
export function SheetShell({
  door,
  company,
  person,
  demo,
  children,
}: {
  door: string;
  company?: string;
  /** Who is in. Without somebody the menu waits for them. */
  person?: { name: string; email: string };
  demo?: SheetDemo;
  children: ReactNode;
}) {
  const t = useTranslations("Sidebar");
  const [menu, setMenu] = useState(false);
  const close = useCallback(() => setMenu(false), []);

  return (
    <div data-app-shell className="flex h-dvh overflow-hidden bg-background">
      <SheetMenu open={menu} onClose={close} door={door} company={company} person={person} demo={demo} />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <HeaderFrame title={t("dashboard")} onOpenSidebar={() => setMenu(true)}>
          <ModeToggle />
        </HeaderFrame>
        <main id="page" tabIndex={-1} className="page-enter outline-none relative flex-1 overflow-y-auto p-4 pb-10 sm:px-6 lg:px-8 lg:pt-3">{children}</main>
      </div>
    </div>
  );
}
