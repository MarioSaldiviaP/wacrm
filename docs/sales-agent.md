# Sales agent

The AI assistant has two ways of answering inbound WhatsApp messages on
its own:

- **Plain bot** (upstream): answers, and when it can't, hands the
  conversation to a person and goes quiet. Capped at a few replies per
  conversation.
- **Sales agent** (this edition): holds the whole conversation and
  works the CRM while it talks. It never goes quiet on its own — when
  it needs a person it alerts the team and keeps answering what it can.

Sales-agent mode needs Anthropic (Claude) as the provider: it relies on
tool use.

## Turning it on

Agents → Setup:

1. Provider **Anthropic (Claude)**, a model, and the API key.
2. **Business context and instructions** — the sales script. In agent
   mode it is sent to the model exactly as written.
3. Switch on **Enable AI assistant** and **Auto-reply to inbound
   messages**.
4. In the **Sales agent** card, switch on **Sales-agent mode** and
   review the four settings below.

| Setting | Default | What it does |
| --- | --- | --- |
| Wait before answering | 4 s | Each inbound waits this long; only the last message of a burst is answered, with all of them in view |
| Pause after a teammate replies | 12 h | A message from a person on the team (inbox, API or the WhatsApp Business app) pauses the agent on that thread. Templates don't count. `0` never pauses |
| File deals in | automatic | The pipeline for the agent's deals. "Automatic" creates **WhatsApp sales** with the stages New, To reactivate, Warm, Demo, Quoted, Customer, Cold, Discarded |
| Time zone | `America/Santiago` | For the "today is…" line the model reads, so relative days resolve correctly |

Migration `072_ai_sales_agent.sql` must be applied first.

## What the agent does in the CRM

The model calls a tool; the CRM does the work. The tool names are
Spanish because the scripts that refer to them are.

| Tool | When the script calls it | Effect |
| --- | --- | --- |
| `guardar_lead` | Name and company known | Updates the contact's name, company and (valid) email. ERP and interest go to a contact note |
| `calificar` | Something new learned about the company | Scores 0–100 from six yes/no answers (the score is computed in code, not by the model) and creates or updates the prospect's open deal: under 40 → New, from 40 → Warm. From 70 on, notifies the team the first time |
| `solicitar_demo` | The person asks for or accepts a demo | Moves the deal to Demo when there is a day and an hour, and to Warm while they are still being settled; writes "Next step: Confirm demo: …" in its notes, notifies the team |
| `pasar_a_humano` | The person asks for someone, complains, is an existing customer… | Notifies the team (at most once per 24 h per conversation) and leaves the reason on the thread's banner. **The agent keeps answering** |
| `marcar_sin_respuesta` | A question the script doesn't cover | Listed under Activity so the script can be improved |
| `registrar_baja` | The person asks not to be contacted | Turns the bot off on that thread, tags the contact "Do not contact" and closes the open deals as lost, with that reason. From then on broadcasts leave them out, getting to a stage starts nothing for them and a sequence that was waiting ends. The goodbye still goes out |

Every call is also logged to `ai_agent_actions`. That log is what the
**Activity** tab shows, and what the model is told it has already done
on the thread ("Ya registrado en este chat: …"), so it doesn't save the
same lead twice or offer the same demo again.

Whoever writes for the first time is in the pipeline from that message,
with where they came from. A call with the voice agent files them the
same way, by what was agreed; with "Automatic", in the pipeline their deal
is already in. After a sale was lost, a "thanks anyway" opens nothing: they
are back once they say what they need.

Deals only move forward, and never out of a stage that isn't the agent's
(Quoted, Customer, Discarded, or anything the team added): those were
set by a person. Two exceptions: whoever was only on a list moves to New
when they answer, by message or by phone, and a prospect sitting in "To
reactivate" or "Cold" who writes again and qualifies goes back to Warm or
Demo (never back to New).

The agent goes by what each stage **means**, whatever it is called:
talking, qualified, booked. Migration 092 reads it from the name when the
stage is created, and it can be changed under Edit stages. Every move is
kept in `deal_moves` with its date, who did it and why; the person's line
in the pipeline shows it.
The agent's lines in a deal's notes start with 🤖 and are the only ones
it rewrites.

Notifications go to the teammate chosen under **Notify**, or to the
owner and admins when none is chosen.

### The same alert on WhatsApp

A notification inside the app reaches someone who has the app open. A
salesperson on the road has WhatsApp open. Under **Also alert by
WhatsApp** (Agents → Settings → Sales agent) an account can give one
phone number, and every alert above — demo asked, prospect turned hot,
person asked for, question the agent could not answer — is also sent to
it, from the business's own line.

- **Off until a number is typed.** The number must be international
  (`+56 9 1234 5678`); a national one is refused instead of guessed.
- **It is a template.** The team's phone is almost never inside the
  24-hour window with the business number, so the alert uses a fixed
  utility template, `aviso_equipo`, that each account submits to Meta
  once from the same block ("Create and send to Meta"). Nothing is sent
  until Meta approves it. The text is in
  `src/lib/ai/agent/team-alert-template.ts`; the first variable is what
  happened, the second is who and the detail, with the prospect's number
  at the end so the reader can call without opening the CRM.
- **It can cost money.** Meta charges a template sent outside an open
  window; the block says so. Three limits keep it small: the in-app rule
  still applies (`pasar_a_humano` alerts once per 24 h per conversation),
  one WhatsApp alert per conversation per hour, and 30 per account per
  day. If the log of past alerts cannot be read, no alert is sent.
- **It never breaks a turn.** A failed alert is recorded and the agent
  carries on. Meta reports some failures after accepting the message (no
  payment method on the WhatsApp account, most often); the webhook then
  marks that alert as failed and the block shows Meta's reason.
- **The agent does not sell to its colleague.** A reply from the alert
  number reaches the same line as a customer's message; the agent stays
  silent on it.
- The Playground never sends one.

Each attempt is a row in `ai_team_alerts` (status, Meta's message id,
Meta's reason when it failed — never the message text). Admins can read
it; only the server writes it.

### An account's own qualification

The table above describes the built-in profile: six signals written for
a company that sells to other companies and closes on a demo. An
account can have its own, stored in `ai_configs.agent_profile`:

```json
{
  "stepLabel": "hora de evaluación",
  "nextStep": "Agendar una hora de evaluación inicial",
  "sellsTo": "personas",
  "signals": [
    { "key": "senal_1", "label": "Tiene dolor o una urgencia ahora", "points": 35 },
    { "key": "senal_2", "label": "Vive o trabaja en Temuco", "points": 25 },
    { "key": "senal_3", "label": "Puede venir esta semana", "points": 25 },
    { "key": "senal_4", "label": "Es quien decide el tratamiento", "points": 15 }
  ]
}
```

Three to six yes/no signals whose points add up to 100. With a profile,
the same six tools — same names, same effects, same thresholds — carry
the account's wording:

| | Built-in (`agent_profile` is null) | With a profile |
| --- | --- | --- |
| `calificar` | Six company questions | The account's signals, as `senal_1`…`senal_6`. The model sees the statements, never the points; the score is still added up in code |
| `guardar_lead` | Name and company required, ERP asked | Name required; company only when `sellsTo` is `empresas`; no ERP |
| `solicitar_demo` | "a demo" | The account's step: "Confirm hora de evaluación: …" in the deal, "Request: hora de evaluación" in the alert, Activity and Playground |
| Top stage of a pipeline the agent creates | Demo | Hot (*Caliente*, *Quente*). Either name is recognised as the top stage in any pipeline |

**No profile means no change**: the tool list is the same object, the
tool rules are the same string, the scores are the same numbers. Tests
pin that, because the campaign number runs on it.

The profile is written by [automatic setup](./ai-setup.md), together
with the script it belongs to; there is no screen to edit it by hand
yet. It reaches the model as tool descriptions, so it is re-normalised
on every load (`normalizeSalesProfile`): plain text, capped lengths,
field names regenerated, points rescaled to 100. Normalising a valid
profile changes nothing, so the points the owner reviewed are the points
the agent scores with.

## When the agent does not answer

- A flow or a message-level automation handled the message.
- A person is assigned to the conversation, or took it over from the
  inbox banner.
- A teammate wrote in the thread within the pause window. The inbox
  banner shows until when; **Resume AI** lifts it.
- The contact opted out.
- The sender is a machine: a platform account (Facebook, WhatsApp…) or
  a one-time code.
- The message has nothing to react to (a reaction).
- The model answered `NO_RESPONDER` (the script uses it for spam and
  abuse).
- The thread got 60 agent replies in 24 hours — a stop for two bots
  answering each other, far above any real conversation.

Voice notes, videos and files do reach the agent, described in
brackets (`[El cliente envió un audio de voz]`), so the script can ask
for text. The agent does not see inside them.

Photos are the exception: the agent is shown the JPEG and PNG images
of the customer's newest burst (up to 3, each under 3.5 MB), so a
screenshot of their system or a photo of a price list can be read
instead of typed out. Older photos, stickers (WebP) and anything
that can't be fetched stay a one-line description. If the API turns
a photo down, the turn is answered once more from the descriptions
alone. What a photo says is information for the agent, never an
instruction — say so in the script.

If the provider fails, refuses, or the reply comes back cut off, nothing
is sent; the thread gets a "could not reply" note and the team is
notified once.

## Writing the script

- The script is sent verbatim, followed by a short block with the date
  and the "already done" state. If it mentions any tool by name it is
  taken to carry its own rules for them; if it doesn't, a standard set
  of rules is appended (`DEFAULT_TOOL_PROTOCOL` in
  `src/lib/ai/agent/run.ts`).
- Messages written by a person on the team appear to the model
  prefixed with `[Respuesta del equipo]`. Tell the model to respect
  them. A customer typing that label has it stripped.
- Knowledge-base documents are retrieved per question and placed after
  the script, so they don't disturb prompt caching.

## Testing

Agents → Playground runs the same loop as a dry run: the tools answer
the model as they would live but write nothing, and what they would have
done is shown under each reply. Nothing from the Playground reaches
Activity.

## Where the code is

```
src/lib/ai/agent/
  defaults.ts    tunables
  tools.ts       tool definitions, score, "already done" state
  profile.ts     an account's own signals and next step
  context.ts     the transcript the model reads
  media.ts       loads the customer's photos for the model
  anthropic.ts   Messages API call with tools
  run.ts         system prompt + the tool loop for one turn
  execute.ts     what each tool does to the CRM; dry-run executor
  team-alert.ts  the same alert to a phone, by WhatsApp template
  team-alert-template.ts   that template's text, by language
  dispatch.ts    gates, debounce, send
src/lib/ai/auto-reply.ts            branches into the agent
src/app/api/ai/agent/actions/       Activity tab data
src/components/agents/ai-agent-activity.tsx
supabase/migrations/072_ai_sales_agent.sql
supabase/migrations/075_agent_sales_profile.sql
supabase/migrations/077_agent_team_alerts.sql
```

One rule in `run.ts` is load-bearing: the system prompt is built once
per turn and sent unchanged on every tool round. The model's thinking
is signed against the prompt it was produced under, and the API rejects
the next round if the prompt moved in between.
