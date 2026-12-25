# WSP Commerce edition

This repository is a fork of [wacrm](https://github.com/ArnasDon/wacrm)
(MIT) that ships as **WSP Commerce by Bossmaker One**. Work happens on
the `wsp-commerce` branch; `main` tracks upstream so its updates can be
merged in.

Edition version: **wsp-1.9.0** (on wacrm 0.8.0).

## What this edition changes

| Area | Change | Where |
| --- | --- | --- |
| Connect a number | "Connect with QR": Meta Embedded Signup and coexistence with the WhatsApp Business app, next to the manual form | [embedded-signup-qr.md](./embedded-signup-qr.md) |
| Sales agent | The auto-reply bot can run as an agent that holds the whole conversation and works the CRM through tools: saves the lead, qualifies and files a deal, logs demo requests, alerts the team and keeps answering, records opt-outs. Anthropic only | [sales-agent.md](./sales-agent.md) |
| Several accounts | One sign-in, several business accounts: an owner creates accounts and switches between them from the sidebar; each keeps its own number, agent, contacts and pipeline | [multi-account.md](./multi-account.md) |
| Automatic setup | Type the business's website: the app reads it and proposes the profile, the agent's script, how to qualify a good customer and the knowledge base, for review before anything is applied; undoable | [ai-setup.md](./ai-setup.md) |
| Own qualification | Each account's agent can score prospects on its own signals and call its next step by its own name (an evaluation, a quote, a visit) instead of the built-in B2B signals and "demo" | [sales-agent.md](./sales-agent.md#an-accounts-own-qualification) |
| Sequences | Automations with waits can stop by themselves: when the contact replies, a person takes the chat, a tag or stage says so, the 24-hour window closed or nothing was left unanswered; hold outside sending hours; count a wait from the start of the run. Plus a scheduler that needs no secret copied by hand | [sequences.md](./sequences.md) |
| Alerts by WhatsApp | The agent's alerts (demo asked, hot prospect, person asked for) can also go to a phone, by WhatsApp, from the business's own line. Off until a number is typed | [sales-agent.md](./sales-agent.md#the-same-alert-on-whatsapp) |
| Scheduled broadcasts | The broadcast wizard can schedule a campaign for a day and time; the server sends it, with the browser closed. Anyone tagged as excluded or filed as a demo before then is skipped; it can be cancelled until it starts | [broadcast-scheduling.md](./broadcast-scheduling.md) |
| Demo chats | A chat where the team tries the system out can be filed as a demo: it leaves the pipeline, gets no sequence and no broadcast, and is kept under its own inbox filter, where the agent still answers it | [demo-chats.md](./demo-chats.md) |
| Templates | Meta's own sample template (`hello_world`) is no longer imported by "Sync from Meta": it cannot be sent to a customer for anything useful and cannot be deleted | `src/lib/whatsapp/meta-sample-template.ts` |
| Brand | Name, isotype, favicon, sign-in screens | `src/lib/brand.ts`, `src/components/brand/`, `public/brand/` |
| Second brand | The same app as **Bossmaker WSP**, in the look of the Bossmaker One home screen, with a switch between the two brands that each business remembers | [brands.md](./brands.md) |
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
`071_whatsapp_config_onboarding_method.sql` and
`072_ai_sales_agent.sql`. Run 072 **before** deploying wsp-1.1.0: the
AI config loader selects its columns, so the assistant stops loading
on a database that doesn't have them yet.

Run `073_multi_account_owner.sql` **before** deploying wsp-1.2.0: the
account switcher calls its RPCs as soon as an owner opens the sidebar.
The migration is additive, so it can go in while 1.1.x is still live.

Run `074_ai_setup_runs.sql` before deploying wsp-1.3.0: the automatic
setup card reads that table as soon as an admin opens AI agents → Setup.
One new table, nothing else changes.

Run `075_agent_sales_profile.sql` **before** deploying wsp-1.4.0, never
after: the agent selects `ai_configs.agent_profile` every time it loads
an account's AI config, so code without the column means an agent that
does not answer. The migration only adds two nullable columns and is
safe while 1.3.0 is still live.

`076_cron_secret.sql` (wsp-1.6.0) can go in before or after the code:
the cron endpoints fall back to `AUTOMATION_CRON_SECRET` when the table
isn't there. Waits in automations only move once a scheduler is calling
those endpoints — see [sequences.md](./sequences.md#the-scheduler).

Run `077_agent_team_alerts.sql` **before** deploying wsp-1.7.0, never
after, for the same reason as 075: the AI config loader selects
`ai_configs.agent_alert_phone`. It adds one nullable column and one
table, and redefines `redeem_invitation` with one more line; safe while
1.6.0 is still live.

`084` to `091` also go **before** the code that reads them, in order.
All of them only add, so the version that is live keeps working.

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
`Api.whatsappConfig.embeddedSignup*`, `Settings.aiConfig.agent.*`,
`Agents.activity.*`, `Agents.tabActivity`, `Agents.playground.{silent,problem,actionsLabel}`,
`Inbox.aiBanner.waiting*`, `Api.ai.agent*`, `Api.ai.loadAgentActionsFailed`,
`Header.{flows,agents}`, `Sidebar.accounts.*`, `Api.account.multi.*`,
`Api.ai.setup.*`, `Settings.aiSetup.*`, `Brand.*`, `Sidebar.lines.*`,
`Dashboard.overview.header.hero.*`, `Automations.builder.rules.*`,
`Automations.builder.config.waitFrom*`, `Automations.builder.preview.waitFromStart`,
`Automations.logs.stepStatus.*`, `LibErrors.engine.sequenceStopped.*`,
`Validation.automations.{waitFromInvalid,rules*}`, `Settings.aiConfig.agent.alert.*`,
`Api.ai.agentAlertPhoneInvalid`, `Inbox.sidebar.demo.*`, `Inbox.conversationList.filterDemo*`,
`Api.contacts.demo*`, `LibErrors.engine.sequenceStopped.demo_chat` and the `AgentEngine`
namespace; `StarterAutomations.follow_up_reminder.description` is reworded). The webhook
route and `src/lib/ai/auto-reply.ts` each gained a small branch for the
sales agent; everything else it needs lives in `src/lib/ai/agent/`.

## Moving over from the wsp-agent Worker

`scripts/wsp-agent-import/` carries a number's history from the
original Cloudflare Worker («wsp-agent») into this CRM: contacts, chat
threads, the pipeline with its seven stages, and each prospect's notes.

- `builder.js` runs in the browser on the Worker panel (signed in),
  reads `/api/conversations`, `/api/conversation` and `/api/pipeline`,
  and fills the data into `import.sql`.
- `import.sql` is one `DO` statement for the Supabase SQL editor — it
  either applies whole or not at all, and can be run again without
  duplicating. Set the owner's email where it says `__OWNER_EMAIL__`.

Chats that happened on the campaign number arrive open; history that
was imported from a personal WhatsApp arrives closed. Imported team
messages do not start a new AI pause; a pause that was running in the
Worker is carried over as it was.

## Changelog

### wsp-1.9.0 — 2026-12-15

- Broadcasts can be scheduled. Step 4 of the wizard offers «Enviar ahora» or «Programar» with a date and time; a scheduled campaign is saved with its recipients frozen and the automations cron (every 5 minutes) starts it when due, so it goes out within 5 minutes of the chosen time with no browser open.
- Starting is a single conditional update (scheduled → sending) plus the Resume delivery lock, so two cron ticks never send it twice.
- At send time, recipients who since got one of the campaign's excluded tags, or were filed as a demo chat, are skipped and recorded as failed with the reason.
- A scheduled broadcast shows its time in the list and a banner with «Cancelar programación» on its page (back to draft, recipients removed). The Resume card is hidden while it is scheduled.
- A scheduled send uses the template's stored header media; overriding it in step 3 is refused for a scheduled send.

### wsp-1.8.0 — 2026-12-14

- **Demo chats.** New button in the inbox contact panel, "File as a test
  demo", for conversations where the team is trying the system out. The
  chat leaves the pipeline (its open deals are removed), no sequence
  follows it up, no broadcast reaches it, and it moves out of every
  working inbox list into a filter of its own, "Test demos". The agent
  keeps answering it, files nothing in the pipeline for it, and marks
  its alerts as a demo. One click takes it back out. Built on a reserved
  tag, so there is no migration. See [demo-chats.md](./demo-chats.md).
- Fix: the Pipelines page opened on the first pipeline created, so an
  account whose deals are in a second one saw an empty board. It now
  opens on the pipeline with the most open deals.

### wsp-1.7.0 — 2026-12-14

- **Alerts by WhatsApp.** The sales agent's alerts can also be sent to a
  phone, by WhatsApp, from the business's own line: new block "Also
  alert by WhatsApp" in the Sales agent card, with the number, the state
  of the template the alerts use (and a button to submit it to Meta) and
  what happened to the last alert. Off until a number is typed; one
  alert per conversation per hour and 30 per day; a failed alert never
  stops the agent. Migration `077_agent_team_alerts.sql` — apply it
  before the code.
- The agent stays silent when the message comes from the alert number
  itself (a colleague answering an alert).
- **Templates.** "Sync from Meta" no longer imports Meta's sample
  template `hello_world`, and removes it from accounts that already had
  it. It is Meta's, not the business's: it cannot be edited or deleted
  and says nothing about the business, yet it sat first in the template
  picker.
- Fix: on a phone, the Sales agent settings were cut off on the right
  (the pipeline selector was wider than the card).

### wsp-1.6.0 — 2026-12-14

- **Sequences.** An automation can now carry rules that are checked each
  time one of its waits ends: stop if the contact replied, stop if a
  person is handling the chat, only if a question of ours was left
  unanswered, only while the 24-hour window is open, skip chosen tags
  and deal stages, and send only during chosen hours (outside them the
  run is held, not dropped). New card in the automation builder; a pill
  marks sequences in the list. Automations without rules run exactly as
  before.
- A wait can count from the start of the run instead of from the
  previous step, so "20 hours after they wrote" stays true when an
  earlier touch was held until morning.
- A run ended by a rule closes as a success with the reason on the log,
  marked "not run" instead of failed.
- The **Follow-up reminder** starter is now a three-hour sequence that
  stops by itself. It used to wait a day and send regardless — to people
  who had already answered, and past the window in which WhatsApp
  accepts a free-form message.
- **Scheduler.** The cron endpoints also accept a secret the database
  keeps for itself (migration `076_cron_secret.sql`), so a pg_cron job
  can drive them with nothing pasted into two dashboards.
  `AUTOMATION_CRON_SECRET` keeps working.
- Fix: the dashboard's Pipeline box opened on the first pipeline, so an
  account whose deals are in a second one (the sales agent's, next to
  the starter pipeline) saw "no open deals". It now opens on the one
  with the most open deals.

### wsp-1.5.0 — 2026-12-14

- A second brand, **Bossmaker WSP**, and a switch between it and WSP
  Commerce (business menu, and Settings → Appearance). Bossmaker WSP
  uses the real Bossmaker isotype and the look of the Bossmaker One home
  screen: graphite night, glass boxes, one lime accent, Outfit and
  JetBrains Mono, pills, a sidebar with round icon plates and a second
  line per page, and the "Cinco chats te esperan." headline on the
  dashboard. The choice is kept per browser and remembered per business.
  No database change.
- WSP Commerce is unchanged and stays the default
  (`NEXT_PUBLIC_APP_BRAND` picks another).
- Pages now render per request (the brand comes from a cookie), the
  sign-in screens included.
- Fix: after switching business, the WhatsApp chip on the dashboard kept
  showing the previous business's state for up to five minutes (the
  browser cached the answer by address). The address now names the
  business.

### wsp-1.4.0 — 2026-12-14

- Each account's agent qualifies its own way. Automatic setup now also
  proposes four to six signals of a good customer for that business,
  with points adding up to 100, and a name for its next step; they are
  shown in the review and applied (and undone) together with the script.
  The agent then scores on those signals, stops asking a person for a
  company and an ERP, and files and announces "hora de evaluación" (or
  whatever the step is) instead of a demo — in the deal, the alert,
  Activity and the Playground. Migration 075 (`ai_configs.agent_profile`,
  `ai_setup_runs.previous_agent_profile`).
- An account without a profile is untouched: same tools, same rules,
  same scores as 1.3.0, checked against the deployed version.
- A pipeline stage called Hot / Caliente / Quente is now recognised as
  the top stage, next to Demo / Meeting / Reunión.

### wsp-1.3.0 — 2026-12-14

- Automatic setup. In AI agents → Setup, an admin types the business's
  website (and/or pastes notes); the app reads up to six public pages
  and proposes a business profile, a script for the agent and
  knowledge-base documents. The proposal is reviewed and edited before
  it is applied, lists what could not be found, and applying can be
  undone — the previous script is kept. Runs on the account's own
  Anthropic key (two calls per run). Migration 074; routes under
  `/api/ai/setup/`.
- The page fetch uses the webhook SSRF guard (public addresses only,
  pinned connection, redirects re-checked), with a new operator
  allow-list `AI_SETUP_ALLOWED_PRIVATE_HOSTS`.
- The account switcher can rename the business in use ("Rename this
  business"); until now the name set at sign-up could not be changed
  from the app.

### wsp-1.2.0 — 2026-12-14

- Several business accounts under one sign-in. Owners get an account
  switcher in the sidebar: the accounts they own, what is waiting in
  each (unread chats, unread alerts, WhatsApp not connected), "New
  business account", and switching. Migration 073; three routes under
  `/api/account/` (`mine`, `switch`, `create`).
- Agent alerts always reach the account owner, also while they are
  working in another of their accounts.
- Leaving or being removed from a shared account returns a user to an
  account they already own, when they have one, instead of creating an
  empty one.

### wsp-1.1.2 — 2026-12-13

- The agent's own pipeline now has the seven stages of the original
  system: New, To reactivate, Warm, Demo, Customer, Cold, Discarded.
- A prospect parked in "To reactivate" or "Cold" who qualifies again
  is moved back to Warm or Demo by the agent.
- `scripts/wsp-agent-import/`: one-off import of the wsp-agent Worker's
  history (contacts, chats, pipeline). No migration.

### wsp-1.1.1 — 2026-12-13

- The sales agent reads the photos a customer has just sent (JPEG and
  PNG, up to 3 per turn) instead of only being told one arrived.
  Stickers are described as stickers. A photo the API rejects no
  longer costs the customer their answer: the turn is retried without
  it. No migration.

### wsp-1.1.0 — 2026-12-13

- Sales-agent mode for the AI assistant (Agents → Setup): tool-using
  agent on Anthropic with six actions wired to contacts, deals,
  notifications and tags; debounce for bursts of messages; automatic
  pause after a teammate replies; Activity tab; Playground dry run that
  shows the actions; migration 072.
- Inbox banner shows the agent's team alert and the teammate-reply
  pause, with "Resume AI" lifting it.
- Notifications: three agent-raised types (team alert, demo requested,
  qualified prospect).
- The webhook now offers every unconsumed inbound to the AI dispatcher
  (the plain bot still answers text only).
- Header shows the right title on Flows and AI Agents.

### wsp-1.0.0 — 2026-12-13

- Connect a number with a QR code (Meta Embedded Signup + coexistence);
  webhook support for `smb_message_echoes`, `history` and
  `smb_app_state_sync`; migration 071.
- WSP Commerce brand: name, isotype, `wsp` theme, light mode by
  default, Archivo + IBM Plex Mono.
- Light mode: readable status colours across the app.
- Dashboard charts follow the theme.
