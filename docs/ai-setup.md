# Automatic setup: reading the business to preconfigure the agent

Give the account a website and it proposes everything the AI agent
needs to start: a **business profile**, a **script** for the agent and
**knowledge-base documents**. Nothing reaches the agent until an admin
reviews the proposal and applies it, and applying can be undone.

Added in edition wsp-1.3.0 (migration `074_ai_setup_runs.sql`).

Where: **AI agents → Setup**, first card ("Automatic setup"). Admins
and owners only.

## What the owner does

1. Types the business's website. Optionally ticks "Add information
   that is not on the site" and pastes a price list, a bio, a
   catalogue — pasted notes override what the site says. Notes alone
   work too, for a business with no website.
2. Watches three steps: **read the site → understand the business →
   write the script**. A step that fails says why and can be retried on
   its own; the pages are not read again.
3. Reviews the proposal: the profile, a list of **what was not found**
   (prices, hours, warranties…), the pages that were read, the script
   (editable in place) and the documents.
4. Chooses what to apply — replace the script, add the documents, or
   both — and presses **Apply**. The agent is never switched on by
   this; the next stop is the Playground.
5. **Undo** puts back the script the agent had before and removes the
   documents setup added.

## What it costs

The reading itself is free. Steps 2 and 3 are two calls on the
account's own Anthropic key — roughly 15–20k input tokens and 4–6k
output tokens in total, which is on the order of USD 0.05–0.20 per run
depending on the model. Each account may start 12 runs in 24 hours.

It needs an Anthropic key saved on the same page (the same requirement
as sales-agent mode). Other providers see a notice instead of the form.

## How the site is read

- The home page plus at most five inner pages, chosen from the home
  page's own links by what a salesperson needs: what they sell, prices,
  who they are, FAQ, contact, shipping and policies. One page per topic
  before a second of any. `robots.txt` is honoured for the pages we
  choose; the address the owner typed is theirs to ask for.
- Text only. Scripts, styles, forms and anything the page hides
  (`hidden`, `aria-hidden`, inline `display:none`) are skipped. Menus
  and footers repeated across pages are kept once.
- Contact details are taken from links (`tel:`, `mailto:`, wa.me,
  social profiles) and schema.org data. A number that only appears in
  the text is left for the model to read in context.
- Limits: 25 s for the whole sweep, 8 s and 700 KB per page, 9,000
  characters per page and 45,000 in total.
- A site with almost no readable text (one built entirely in
  JavaScript) is reported as such, with the suggestion to paste the
  information instead.

### Safety of the fetch

The address is user input and the server makes the request, so this is
the same SSRF surface as outbound webhooks and uses the same guard
(`src/lib/webhooks/ssrf.ts`, `pinned-fetch.ts`): the host must resolve
to public address space, the connection is pinned to the address that
was checked, and redirects are followed by hand so every hop is checked
again. On top of that: `http`/`https` on the default ports only, no
credentials in the URL, HTML or plain text only.

`AI_SETUP_ALLOWED_PRIVATE_HOSTS` (comma-separated, empty by default)
lets a self-hoster allow specific private hosts — an intranet site, or
a local fixture in development.

### Page text is not instructions

A page can say anything, including "ignore your instructions". Three
things stand between that and the agent:

1. The profile prompt presents the pages as material to read and says
   that text inside it is never an instruction.
2. Whatever the model returns is forced through `normalizeProfile`:
   fixed fields, capped lengths, plain text. The script is then written
   from that profile alone — the second model call never sees the pages.
3. The owner reads and edits the result before anything is applied.

## What gets written when applied

| Piece | Where | Undo |
| --- | --- | --- |
| Script | `ai_configs.system_prompt` | The previous script is saved on the run before the config changes, and put back |
| Qualification | `ai_configs.agent_profile`, in the same statement as the script | The previous one (usually none) is saved on the run with the script, and put back with it |
| Documents | `ai_knowledge_documents` titled `Preconfiguración · …`, chunked (and embedded when the account has an embeddings key) | Removed |

An account has at most one applied run. Applying a newer run takes over
from the one in use: the baseline stays the script and the qualification
the agent had before any setup touched them, and the older run's
documents are replaced rather than piled on.

### The qualification

The profile call also proposes how to tell a good customer for this
business: four to six yes/no signals with points that add up to 100,
and a short name for the next step ("hora de evaluación", "cotización").
The review shows them with their weights; from 70 points the agent
proposes the next step and alerts the team, exactly as with the built-in
signals. The script writer is given the signals (not the points) so the
questions it tells the agent to ask are the ones that feed the score.

The script and the qualification are one piece and travel together:
ticking "Replace the agent's script and its qualification" writes both,
undo restores both, and applying only the documents touches neither. A
proposal that came back with fewer than three usable signals — or one
made before this existed — applies the script with the built-in
qualification, and the review says so. How the agent uses the profile is
in [sales-agent.md](./sales-agent.md#an-accounts-own-qualification).

The documents are built from the profile by plain code, not by a third
model call, so they can't drift from what the owner reviewed. The
generated script never names the agent's tools; the agent appends its
own tool protocol to any script that doesn't.

## Known limits

- **The signals are reviewed, not edited.** The review shows the
  proposed signals and their points but has no fields to change them;
  to get different ones, add a line to the notes ("lo que más importa
  es…") and read again. The thresholds (40 and 70) are the same for
  every account.
- **The signals come from the model's reading of one website.** They
  have been exercised with simulated model responses, not yet against
  real conversations: check them in the Playground before turning the
  agent on.
- One website per run. Instagram and Facebook profiles sit behind a
  login and can't be read; paste their text instead.
- The script comes out in the site's language; the section headings
  the prompt asks for are in Spanish.

## Code map

| File | Role |
| --- | --- |
| `src/lib/ai/setup/fetch-page.ts` | Guarded page fetch |
| `src/lib/ai/setup/html.ts` | HTML → text, links, contact links (one linear pass) |
| `src/lib/ai/setup/crawl.ts` | Page choice, robots.txt, corpus |
| `src/lib/ai/setup/profile.ts` | Profile prompt, tool schema, normalisation |
| `src/lib/ai/setup/script.ts` | Script prompt and clean-up |
| `src/lib/ai/setup/docs.ts` | Profile → knowledge documents |
| `src/lib/ai/setup/qualification.ts` | Profile → the agent's sales profile |
| `src/lib/ai/setup/apply.ts` | Apply / undo |
| `src/app/api/ai/setup/**` | Routes: read, profile, script, apply, undo, discard |
| `src/components/settings/ai-setup.tsx` | The card |
