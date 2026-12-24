import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages, getTranslations } from 'next-intl/server';
import localFont from "next/font/local";
import Script from "next/script";
import "./globals.css";
import { BrandProvider } from "@/hooks/use-brand";
import { ThemeProvider } from "@/hooks/use-theme";
import { Light } from "@/components/layout/light";
import { LivingLight } from "@/components/layout/living-light";
import { ThemedToaster } from "@/components/themed-toaster";
import { BRAND_IDS, BRANDS, brandOf } from "@/lib/brand";
import { getRequestBrandId } from "@/lib/brand-request";
import {
  DEFAULT_MODE,
  DEFAULT_THEME,
  MENU_STORAGE_KEY,
  MODE_STORAGE_KEY,
  MODES,
  STORAGE_KEY,
  THEME_IDS,
} from "@/lib/themes";

// Brand typography, self-hosted (see ./fonts/README.md): Archivo for
// text and headings, IBM Plex Mono for figures and data. Local files
// keep the build independent of Google Fonts.
const archivo = localFont({
  src: "./fonts/archivo-latin-wght.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-sans",
  display: "swap",
});

const plexMono = localFont({
  src: [
    { path: "./fonts/ibm-plex-mono-latin-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-mono-latin-500.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-plex-mono",
  display: "swap",
});

// Bossmaker WSP typography — the faces of the Bossmaker One app:
// Outfit for everything that is read, JetBrains Mono for data and
// labels. Not preloaded: a WSP Commerce visitor never downloads them.
const outfit = localFont({
  src: "./fonts/outfit-wght.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-outfit",
  display: "swap",
  preload: false,
});

const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-wght.woff2",
  weight: "100 800",
  style: "normal",
  variable: "--font-jetbrains",
  display: "swap",
  preload: false,
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Metadata");
  const brand = brandOf(await getRequestBrandId());
  return {
    title: {
      default: brand.title,
      template: `%s — ${brand.name}`,
    },
    description: t("description"),
    robots: {
      index: false,
      follow: false,
    },
    icons: {
      icon: [{ url: brand.iconSrc, type: "image/svg+xml" }],
      apple: [{ url: brand.appleIconSrc, sizes: "180x180" }],
    },
    formatDetection: {
      email: false,
      address: false,
      telephone: false,
    },
  };
}

export async function generateViewport(): Promise<Viewport> {
  const brand = brandOf(await getRequestBrandId());
  return {
    themeColor: brand.themeColor,
    colorScheme: brand.forcedMode ?? "dark light",
  };
}

// Brands that are one look pin the mode; the boot script must not let
// a stored light/dark choice override them.
const FORCED_MODES = Object.fromEntries(
  BRAND_IDS.filter((id) => BRANDS[id].forcedMode).map((id) => [id, BRANDS[id].forcedMode]),
);

// Inline boot script — runs before React hydrates so the user's
// chosen accent (data-theme) AND mode (data-mode) are on the <html>
// element before first paint. Without this every page load flashes
// the server-rendered defaults for a frame before the React tree
// mounts and applies the picked values.
//
// Kept dependency-free (no imports, no JSX) — must be a string the
// browser can run as a single <script>. Knowledge of valid ids is
// sourced from the THEME_IDS / MODES constants so adding one doesn't
// silently break the boot path.
const THEME_BOOT_SCRIPT = `
(function(){
  var d = document.documentElement;
  try {
    var THEME_KEY = ${JSON.stringify(STORAGE_KEY)};
    var THEME_DEFAULT = ${JSON.stringify(DEFAULT_THEME)};
    var THEMES = ${JSON.stringify(THEME_IDS)};
    var savedTheme = localStorage.getItem(THEME_KEY);
    d.dataset.theme = THEMES.indexOf(savedTheme) !== -1 ? savedTheme : THEME_DEFAULT;

    var MODE_KEY = ${JSON.stringify(MODE_STORAGE_KEY)};
    var MODE_DEFAULT = ${JSON.stringify(DEFAULT_MODE)};
    var MODES = ${JSON.stringify(MODES)};
    var FORCED = ${JSON.stringify(FORCED_MODES)};
    var forced = FORCED[d.dataset.brand];
    var savedMode = localStorage.getItem(MODE_KEY);
    d.dataset.mode = forced || (MODES.indexOf(savedMode) !== -1 ? savedMode : MODE_DEFAULT);

    // The menu: open, unless somebody folded it.
    d.dataset.menu = localStorage.getItem(${JSON.stringify(MENU_STORAGE_KEY)}) === "rail" ? "rail" : "open";
  } catch (_e) {
    d.dataset.theme = ${JSON.stringify(DEFAULT_THEME)};
    d.dataset.mode = ${JSON.stringify(FORCED_MODES)}[d.dataset.brand] || ${JSON.stringify(DEFAULT_MODE)};
  }
})();
`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const messages = await getMessages();
  const brand = brandOf(await getRequestBrandId());

  return (
    <html
      lang={locale}
      data-brand={brand.id}
      data-theme={DEFAULT_THEME}
      data-mode={brand.forcedMode ?? DEFAULT_MODE}
      className={`${archivo.variable} ${plexMono.variable} ${outfit.variable} ${jetbrainsMono.variable} h-full antialiased`}
      // The `theme-boot` script below rewrites `data-theme` and
      // `data-mode` on <html> from localStorage before React hydrates,
      // so for any non-default choice the client DOM intentionally
      // differs from the server-rendered defaults. suppressHydration-
      // Warning silences the expected mismatch — it only applies to
      // this element's own attributes, so genuine mismatches in
      // children still surface.
      suppressHydrationWarning
    >
      <head>
        <Script
          id="theme-boot"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }}
        />
      </head>
      <body className="min-h-full bg-background text-foreground font-sans">
        <NextIntlClientProvider messages={messages} locale={locale}>
          <BrandProvider brandId={brand.id}>
            <ThemeProvider>
              <LivingLight />
              {children}
              <Light />
              <ThemedToaster />
            </ThemeProvider>
          </BrandProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
