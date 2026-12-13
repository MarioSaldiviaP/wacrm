# WSP Commerce edition

This repository is a fork of [wacrm](https://github.com/ArnasDon/wacrm)
(MIT) that ships as **WSP Commerce by Bossmaker One**. Work happens on
the `wsp-commerce` branch; `main` tracks upstream so its updates can be
merged in.

Edition version: **wsp-1.0.0** (on wacrm 0.8.0).

## What this edition changes

| Area | Change | Where |
| --- | --- | --- |
| Connect a number | "Connect with QR": Meta Embedded Signup and coexistence with the WhatsApp Business app, next to the manual form | [embedded-signup-qr.md](./embedded-signup-qr.md) |
| Brand | Name, isotype, favicon, sign-in screens | `src/lib/brand.ts`, `src/components/brand/`, `public/brand/` |
| Theme | `wsp` accent (green, mint, graphite) as the default, light mode as the default. The upstream accents and dark mode stay in Settings → Appearance | `src/app/globals.css`, `src/lib/themes.ts` |
| Light mode | Status colours written for dark surfaces (`text-amber-300`, `bg-red-950/30`…) are re-pointed in light mode so warnings and errors stay readable | `src/app/globals.css` |
| Typography | Archivo + IBM Plex Mono, self-hosted (the build no longer calls Google Fonts) | `src/app/fonts/` |
| Charts | Dashboard series follow the active theme (`accent`, `accent2`) | `src/components/tremor/chart-colors.ts` |
| Wording | The catalogues still say "wacrm"; the name is swapped when they load | `applyBrandToMessages` in `src/lib/brand.ts` |

## Deploying

Same as upstream (see the README), plus:

```
NEXT_PUBLIC_APP_LOCALE=es
META_APP_ID=<app id>
META_EMBEDDED_SIGNUP_CONFIG_ID=<configuration id>   # enables "Connect with QR"
```

Apply every file in `supabase/migrations/` in order, including
`071_whatsapp_config_onboarding_method.sql`.

## Staying current with upstream

```
git remote add upstream https://github.com/ArnasDon/wacrm   # once
git fetch upstream
git checkout wsp-commerce
git merge upstream/main
```

Conflicts are most likely in `src/app/globals.css`, `src/app/layout.tsx`
and the four `messages/*.json` files (this edition only adds keys:
`Settings.whatsapp.qr*`, `Settings.appearance.themes.wsp`,
`Api.whatsappConfig.embeddedSignup*`).

## Changelog

### wsp-1.0.0 — 2026-12-13

- Connect a number with a QR code (Meta Embedded Signup + coexistence);
  webhook support for `smb_message_echoes`, `history` and
  `smb_app_state_sync`; migration 071.
- WSP Commerce brand: name, isotype, `wsp` theme, light mode by
  default, Archivo + IBM Plex Mono.
- Light mode: readable status colours across the app.
- Dashboard charts follow the theme.
