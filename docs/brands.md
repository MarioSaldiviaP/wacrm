# Two brands, one app

Bossmaker is one brand with two products, One and WSP. This is Bossmaker
WSP. A client can run the same one under its own
brand, and WSP Commerce is the first that does:

| | Bossmaker WSP | WSP Commerce |
| --- | --- | --- |
| What it is | The CRM under its own name, and the default | The same CRM under a client's brand |
| Look | One look, dark: graphite night, glass boxes, the aurora | White, mint and green; light by default, dark available; six accents |
| Type | Outfit + JetBrains Mono | Archivo + IBM Plex Mono |
| Mark | The Bossmaker isotype: two strokes, in line, never on a plate | Green isotype |
| Sign-in lockup | Mark and name in one line, never stacked | Mark above the name |

The interface is one: the layout, the menu, the lines and the motion are
the same under every brand. Data, accounts, agents and permissions are
identical too. A brand brings its name, mark, faces and colours, never
what anyone may see or do.

## What the interface keeps to

- The brand colour is a gradient that moves, on what advances or is in
  hand: a stroke, a ring, a word. It fills only primary buttons and
  toggles. Everything else is neutral, amber warns and red is a failure.
- A menu row is one line: icon, name and how many wait there.
- One line per person is how a pipeline is seen live. The funnel is for
  reports.
- No colour stands for a stage or for where somebody came from.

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
themselves. `NEXT_PUBLIC_APP_BRAND` sets that default (`bossmaker-wsp`
unless set): a client's own deployment sets it to its brand.

Under Bossmaker WSP the light/dark toggle and the accent picker step
aside — the brand is one look. Your stored mode and accent are not
touched and are back the moment you return to WSP Commerce.

## Where it lives

| File | Role |
| --- | --- |
| `src/lib/brand.ts` | The registry: names, marks, title, `forcedMode`; `applyBrandToMessages` |
| `src/lib/brand-request.ts` | The brand of a request (cookie → brand), server only |
| `src/lib/brand-choice.ts` | Cookie string and the business → brand memory |
| `src/hooks/use-brand.tsx` | `BrandProvider`, `useBrand`, and the per-business sync |
| `src/components/brand/` | `BrandMark`, `BrandWordmark`, `BrandLockup`, `BrandSwitch` |
| `src/app/globals.css` | The interface for all, and the `html[data-brand="bossmaker-wsp"]` colours at the end |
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
