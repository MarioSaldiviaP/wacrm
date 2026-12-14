# Two brands, one app

The same deployment shows itself under two names:

| | WSP Commerce | Bossmaker WSP |
| --- | --- | --- |
| What it is | The campaign brand | The same CRM as a module of Bossmaker One |
| Look | White, mint and green; light by default, dark available; six accents | One look, dark: graphite night, glass boxes, a single lime accent, aurora on what is alive |
| Type | Archivo + IBM Plex Mono | Outfit + JetBrains Mono |
| Mark | Green isotype | The Bossmaker isotype: two strokes, in line, never on a plate |
| Sign-in lockup | Mark above the name | Mark and name in one line — never stacked |
| Sidebar | One line per page | Round plates for the icons, a second line saying what each page is for |
| Home | "Good afternoon, Mario" | The date in a pill, then "Cinco chats te esperan." with the count in the aurora |

Data, accounts, agents and permissions are identical. The brand changes
names and colours, never what anyone may see or do.

## Switching

- **Business menu** (bottom of the sidebar, owners): "Brand for this
  business".
- **Settings → Appearance** (everyone): the same switch.

Picking a brand reloads the page. The choice is kept in the browser:

- a cookie, `wacrm.brand`, which the server reads so the name, the page
  title, the tab icon and every sentence that names the product are
  right in the first HTML — no flash of the other brand;
- a map business → brand in `localStorage` (`wacrm.brand.accounts`), so
  each business comes back with the brand it was last used with. Switch
  to the campaign account and the app is WSP Commerce; switch to your
  own and it is Bossmaker WSP. A business with no remembered brand keeps
  the one in use.

It is per browser, not per account in the database: a teammate on
another computer starts on the deployment's default and can switch for
themselves. `NEXT_PUBLIC_APP_BRAND` sets that default (`wsp-commerce`
unless set).

Under Bossmaker WSP the light/dark toggle and the accent picker step
aside — the brand is one look. Your stored mode and accent are not
touched and are back the moment you return to WSP Commerce.

## Where it lives

| File | Role |
| --- | --- |
| `src/lib/brand.ts` | The registry: names, marks, title, flags (`forcedMode`, `navLines`, `hero`); `applyBrandToMessages` |
| `src/lib/brand-request.ts` | The brand of a request (cookie → brand), server only |
| `src/lib/brand-choice.ts` | Cookie string and the business → brand memory |
| `src/hooks/use-brand.tsx` | `BrandProvider`, `useBrand`, and the per-business sync |
| `src/components/brand/` | `BrandMark`, `BrandWordmark`, `BrandLockup`, `BrandSwitch` |
| `src/app/globals.css` | The `html[data-brand="bossmaker-wsp"]` block at the end |
| `src/app/layout.tsx` | `data-brand` on `<html>`, title, icons, theme colour, fonts |

The Bossmaker WSP tokens are the Bossmaker One app's own
(`[data-skin="bossmaker"]` and the `.bm3` home-screen block in its
stylesheet): copy tokens, never loose colours. The isotype and the two
font files are that app's files, unmodified.

Reading the cookie makes every page render per request, including the
sign-in screens, which used to be prerendered.

## Adding a brand

1. Add its id and definition in `src/lib/brand.ts`.
2. Put its marks under `public/brand/`.
3. If it has a look of its own, add an `html[data-brand="<id>"]` block
   at the end of `globals.css` (every selector scoped to the brand — a
   test checks this).
4. Add its swatch in `src/components/brand/brand-switch.tsx`.
