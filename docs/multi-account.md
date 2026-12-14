# Several business accounts under one login

One person can run WhatsApp for several businesses — their own and
their clients' — from a single sign-in. Each business is a separate
**account**: its own WhatsApp number, AI agent, contacts, inbox,
pipeline, templates, API keys and team. Nothing is shared between
accounts.

Added in edition wsp-1.2.0 (migration `073_multi_account_owner.sql`).

## How it works for the user

- Owners see a **switcher** at the bottom of the sidebar with the
  account they are working in. Opening it lists every account they
  own, with what is waiting in each: conversations with unread
  messages, their own unread alerts, and whether WhatsApp is connected.
- **New business account** asks for a name, creates the account and
  opens it on Settings → WhatsApp connection, which is where a new
  account starts.
- **Rename this business** changes the name of the account in use
  (wsp-1.3.0). It is the name the team sees; the name customers see on
  WhatsApp is set in Meta.
- Picking another account reloads the app in that account. The badge
  on the switcher is the total waiting in the *other* accounts, so
  nothing goes unnoticed while working elsewhere.

Numbers keep being answered in every account, whichever one is on
screen: the webhook and the AI agent never look at which account its
owner has open.

## The model

| Piece | Rule |
| --- | --- |
| `accounts.owner_user_id` | No longer unique — an owner may own several accounts (up to 20, a backstop against scripts, not a pricing rule) |
| `profiles.account_id` | Unchanged: the single **active** account. Every RLS policy and API route keeps reading it, so a session only ever sees one account's data |
| Switching | `switch_account(uuid)` — a `SECURITY DEFINER` RPC, allowed only between accounts the caller owns |
| Creating | `create_business_account(text)` — owner only; inherits the currency of the account the owner is in; does not move the caller |
| Listing | `list_my_accounts()` — the caller's accounts with the counts the switcher shows |

API: `GET /api/account/mine`, `POST /api/account/switch`
`{ account_id }`, `POST /api/account/create` `{ name, switch? }`.

Agent alerts (team alert, demo requested, qualified prospect) go to
the account's owner even when their profile is in another account;
they wait there and show on the switcher.

## Limits (deliberate, for now)

- **Owners only.** A teammate invited to someone else's account still
  belongs to that one account. If they also own accounts, they leave
  the shared account first ("Leave account" now returns them to an
  account they already own instead of creating an empty one).
- While the owner works in account B, account A's Members list does
  not show them, and A's teammates cannot assign conversations to
  them. Alerts still reach the owner.
- A WhatsApp number can be connected to one account only.
- There is no "delete account" yet. An unused account is harmless; it
  can be removed in the database.
- Plan limits (how many accounts a subscription includes) are not
  enforced here; the cap is 20 per owner.

## Connecting each account's number

Each account connects its own number in Settings → WhatsApp
connection. Several accounts on one Meta App work out of the box —
see [multi-waba.md](./multi-waba.md), setup A.

## Deploying

Run `073_multi_account_owner.sql` **before** deploying wsp-1.2.0. The
migration is additive and safe to apply while the previous version is
live; the new version calls its RPCs as soon as an owner opens the
sidebar.
