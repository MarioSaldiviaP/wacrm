"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { BrandAccountSync } from "@/hooks/use-brand";
import { useSheetGuest } from "@/hooks/use-sheet-guest";
import { leaveDemo } from "@/components/demo/demo-menu";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { CommandMenu } from "@/components/layout/command-menu";
import { ControlChat } from "@/components/control/control-chat";
import type { SheetDemo } from "@/components/sheets/sheet-demo";
import { SheetMenu } from "@/components/sheets/sheet-menu";
import { AccountAccessAlert } from "@/components/layout/account-access-alert";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { BrowserNotificationsListener } from "@/components/notifications/browser-notifications-listener";

/** The example a client looks at from their call sheet is this very page. */
const HERE: SheetDemo = { ready: true, busy: null, open: async () => {} };

// Auth-gated dashboard shell. Extracted from the layout so the layout
// itself can stay a server component and export metadata (noindex) —
// client components can't export Next's metadata object.

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const { user, profile, loading, accountId } = useAuth();
  const guest = useSheetGuest();
  const router = useRouter();
  const t = useTranslations("DashboardShell");

  // Sidebar drawer state — only used on mobile. On lg+ the sidebar is
  // always visible and this stays at `false` (ignored by the component).
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);
  const [controlOpen, setControlOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const openControl = useCallback(() => setControlOpen(true), []);
  // The second tap of a double one doesn't undo the first.
  const toggledAt = useRef(0);
  const toggleControl = useCallback(() => {
    if (Date.now() - toggledAt.current < 700) return;
    toggledAt.current = Date.now();
    setControlOpen((open) => !open);
  }, []);
  const openSearch = useCallback(() => setSearchOpen(true), []);

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div data-app-shell className="flex h-dvh overflow-hidden bg-background">
      {/* Reports this tab's online/away presence once we know a user is
          signed in. Headless — renders nothing. */}
      <PresenceHeartbeat />
      {/* Brings back the brand this business was last used with.
          Headless — renders nothing. */}
      <BrandAccountSync accountId={accountId} />
      {/* Desktop alerts for new customer messages (opt-in via Settings →
          Your profile). Headless — renders nothing. */}
      <BrowserNotificationsListener />
      {guest ? (
        <SheetMenu
          open={sidebarOpen}
          onClose={closeSidebar}
          door={guest.door}
          company={guest.company}
          person={{ name: profile?.full_name ?? "", email: profile?.email ?? "" }}
          demo={HERE}
          onBack={guest.visiting ? () => void leaveDemo().then(() => window.location.assign("/dashboard")) : undefined}
        />
      ) : (
        <Sidebar open={sidebarOpen} onClose={closeSidebar} onSearch={openSearch} />
      )}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-clip">
        <Header
          onOpenSidebar={() => setSidebarOpen(true)}
          onToggleControl={toggleControl}
          controlOpen={controlOpen}
          onOpenSearch={openSearch}
        />
        {/* Thinner horizontal padding on mobile so cards have room to breathe. */}
        <main id="page" tabIndex={-1} className="page-enter relative flex-1 overflow-y-auto scroll-pb-28 p-4 pb-10 outline-none has-data-full:p-0! sm:px-6 lg:px-8 lg:pt-2 lg:pb-28">
          {/* Above every page: writes are being rejected and here's why.
              Renders nothing unless the account/role failed to resolve. */}
          <AccountAccessAlert />
          {children}
        </main>
        {/* Over the foot of the page, which goes out under it: nothing moves when it speaks. */}
        <ControlChat key={accountId} open={controlOpen} onOpen={openControl} onClose={() => setControlOpen(false)} />
      </div>
      <CommandMenu open={searchOpen} onOpenChange={setSearchOpen} onOpenControl={openControl} />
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
