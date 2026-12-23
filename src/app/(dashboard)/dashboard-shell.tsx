"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useDemoClient, useDemoView } from "@/hooks/use-demo-mode";
import { DemoScreens } from "@/components/demo/demo-screens";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { BrandAccountSync } from "@/hooks/use-brand";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { CommandMenu } from "@/components/layout/command-menu";
import { ControlChat } from "@/components/control/control-chat";
import { AccountAccessAlert } from "@/components/layout/account-access-alert";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { BrowserNotificationsListener } from "@/components/notifications/browser-notifications-listener";

// Auth-gated dashboard shell. Extracted from the layout so the layout
// itself can stay a server component and export metadata (noindex) —
// client components can't export Next's metadata object.

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const { user, loading, accountId } = useAuth();
  const router = useRouter();
  const t = useTranslations("DashboardShell");
  const [view] = useDemoView();
  const demo = view !== "real";
  const client = useDemoClient();
  const company = (view === "cliente" && client) || undefined;

  // Sidebar drawer state — only used on mobile. On lg+ the sidebar is
  // always visible and this stays at `false` (ignored by the component).
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);
  const [controlOpen, setControlOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const openControl = useCallback(() => setControlOpen(true), []);

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div data-app-shell className="flex h-screen overflow-hidden bg-background">
      {/* Reports this tab's online/away presence once we know a user is
          signed in. Headless — renders nothing. */}
      <PresenceHeartbeat />
      {/* Brings back the brand this business was last used with.
          Headless — renders nothing. */}
      <BrandAccountSync accountId={accountId} />
      {/* Desktop alerts for new customer messages (opt-in via Settings →
          Your profile). Headless — renders nothing. */}
      {!demo && <BrowserNotificationsListener />}
      <Sidebar open={sidebarOpen} onClose={closeSidebar} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header
          onOpenSidebar={() => setSidebarOpen(true)}
          demo={demo}
          onToggleControl={() => setControlOpen((open) => !open)}
          controlOpen={controlOpen}
          onOpenSearch={() => setSearchOpen(true)}
        />
        {/* Thinner horizontal padding on mobile so cards have room to breathe. */}
        <main className="page-enter relative flex-1 overflow-y-auto p-4 sm:p-6">
          {/* Above every page: writes are being rejected and here's why.
              Renders nothing unless the account/role failed to resolve. */}
          {!demo && <AccountAccessAlert />}
          {/* In a demo view no real page is mounted, so none reads the account. */}
          {demo ? <DemoScreens key={`${view}:${company}`} view={view} company={company} /> : children}
        </main>
      </div>
      {!demo && (
        <>
          <CommandMenu open={searchOpen} onOpenChange={setSearchOpen} onOpenControl={openControl} />
          <ControlChat key={accountId} open={controlOpen} onClose={() => setControlOpen(false)} />
        </>
      )}
    </div>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <DashboardShellInner>{children}</DashboardShellInner>
    </AuthProvider>
  );
}
