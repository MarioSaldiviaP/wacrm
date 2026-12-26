# Sequences

A sequence is an automation with waits in it: "three hours later, write
again; twenty hours later, once more". Upstream automations can already
wait. What they could not do is the part that makes a follow-up safe to
switch on:

- stop when the contact answered in the meantime,
- stay out of a thread a teammate took over,
- skip people who opted out, are customers already, or reached a stage
  where a person follows up,
- keep quiet at night,
- not send a free-form message after WhatsApp's 24-hour window closed,
- not chase someone when nothing was left unanswered.

This edition adds those as **sequence rules** on the automation, a way
to count a wait **from the start of the run**, and a **scheduler that
needs no secret copied by hand**.

Nothing changes for an automation without rules: the tests pin that a
plain wait still goes on whatever happened meanwhile, exactly as before.
With or without rules, a run ends as soon as its contact asks not to be
contacted.

## Starting at a stage

The trigger **Gets to a stage** starts an automation when a deal gets to
Listed, Talking, Qualified, Booked, Quoted, Bought, Returning, On hold
or Out, whatever that stage is called in the pipeline. The scheduler picks
the moves up once they have stood for two minutes, so a card dropped on
the wrong stage starts nothing. Neither does stepping back along the path,
or opening again a sale that had been closed. Somebody with two deals that
get there together starts it once, and a deal the automation itself opens
starts nothing by where it lands. When the deal leaves that stage, the
runs it started there end.

Two steps go with it: **Alert the team** and **Leave a task**.

## Rules

Automations → open one → the **Sequence rules** card between the trigger
and the steps. They are stored in `trigger_config.rules` and work with
any trigger.

| Rule | Key | Ends or holds the run when… |
| --- | --- | --- |
| Stop if the contact replies | `stop_on_reply` | the contact wrote after the run started |
| Stop if a person is handling the chat | `stop_on_human` | the thread is assigned, the bot is off on it (taken over, or opted out), a teammate's pause is running, or a teammate wrote after the run started |
| Only if a question of ours was left unanswered | `open_question_only` | the newest message on the thread is the contact's, or is ours and does not end in a question |
| Only while the 24-hour window is open | `service_window_only` | 24 hours (less ten minutes) passed since the contact's last message |
| Skip these tags | `skip_tag_ids` | the contact has any of them |
| Skip these stages | `skip_stage_ids` | the contact has an open deal in any of them |
| Send only during these hours | `hours`, `timezone` | the clock in that zone is outside `HH:mm-HH:mm` — the run is **held** until it opens, not ended |

**When they are checked.** Every time one of the automation's waits
comes due, just before the next step. Not when the automation is
triggered, and not between two steps with no wait between them — so a
sequence starts with a wait.

**Order.** Reasons to end come before the clock. A run that would be
held until 09:00 only to be past the 24 hours by then is ended on the
spot.

**"A question of ours"** is checked once per run. By the second touch
the newest message is the first touch itself, which need not be a
question; the run already confirmed the one that mattered.

**Why the first rule isn't enough on its own.** A new inbound message
already replaces a run parked at the *same* wait (migration 065). It
does nothing for a run parked at a later one: without
`stop_on_reply`, the second touch goes out to someone who answered the
first.

**If the facts can't be read** (a database error) the run fails and
sends nothing. A rule is never skipped.

A run ended by a rule closes as *success* in the log, with the reason
on the wait it was parked at ("sequence stopped: the contact replied")
and a neutral mark instead of a red one. It did what it was built to do.

## Waits counted from the start

A wait step has **Count from**: *the previous step* (upstream behaviour)
or *the start of the sequence* (`"from": "start"`).

```
wait 3 hours   (from the start)   → touch 1
wait 20 hours  (from the start)   → touch 2
```

Counted from the previous step, a first touch held from 02:58 until
09:00 would push the second one to 05:00 two days later — past the
window. Counted from the start, it lands 20 hours after the customer
wrote, whatever happened to the first. A time already in the past runs
at once.

## A follow-up that is safe to switch on

The **Follow-up reminder** starter is now this sequence (it used to be
"wait one day, send a message", which fired on people who had answered
and then failed at Meta because the window had closed):

- trigger: new message received
- rules: stop on reply, stop on human, 24-hour window only
- wait 3 hours from the start → send the message

With the sales agent on, add **Only if a question of ours was left
unanswered**: the agent ends most of its messages with a question and
closes a finished conversation without one, so this is what tells "they
went quiet mid-way" from "we said goodbye".

Automation messages are sent as the bot, so they do not pause the agent;
when the contact answers a touch, the agent picks the thread up with the
touch in view.

## The scheduler

Waits, visits and flow timeouts only move when something calls

```
GET /api/automations/cron   # waits, scheduled broadcasts and visits
GET /api/flows/cron
GET /api/erp/cron           # only with a connected ERP
```

with the shared secret in the `x-cron-secret` header. **Nothing does
that by default** — on a fresh deployment a wait step parks forever.

The secret can live in either of two places (`src/lib/cron/auth.ts`):

1. `AUTOMATION_CRON_SECRET` in the environment — upstream; for an
   external pinger or a Docker sidecar.
2. The single row of `app_cron_secret` (migration
   `076_cron_secret.sql`). The database generates it; a job in the same
   database sends it. Nobody copies a secret between dashboards, and it
   never leaves the database and the app's server.

Either one is accepted. With neither, the endpoints answer 503.

### Switching it on with pg_cron (Supabase)

After migration 076, in the SQL editor, with your deployment's address:

```sql
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'wacrm-automations',
  '*/5 * * * *',
  $$
  select net.http_get(
    url := 'https://YOUR-APP/api/automations/cron',
    headers := jsonb_build_object(
      'x-cron-secret', (select secret from public.app_cron_secret)
    ),
    timeout_milliseconds := 30000
  );
  $$
);

select cron.schedule(
  'wacrm-flows',
  '3 * * * *',
  $$
  select net.http_get(
    url := 'https://YOUR-APP/api/flows/cron',
    headers := jsonb_build_object(
      'x-cron-secret', (select secret from public.app_cron_secret)
    ),
    timeout_milliseconds := 30000
  );
  $$
);
```

With a connected ERP, a third one like it: `wacrm-erp`, `33 * * * *`,
`/api/erp/cron`.

Keep the hourly ones at least three minutes after a five-minute mark.
At minute 7 every call failed with "Error in the HTTP2 framing layer":
two minutes after the previous call, pg_net picks up a connection the
host has already closed.

Every five minutes is the resolution of a wait: a touch due at 13:00
goes out by 13:05. That is 8,640 calls a month for automations and 720
for flows.

To check it is running: `select jobname, status, return_message,
start_time from cron.job_run_details order by start_time desc limit 5;`
and, for the answers, `select status_code, content from
net._http_response order by created desc limit 5;` (a healthy call is
200 with `{"processed":0,…}`).

To stop it: `select cron.unschedule('wacrm-automations');`.

To replace the secret: `update app_cron_secret set secret =
replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');`
— the job reads it on every run, and the app within a minute.

## Where the code is

```
src/lib/automations/
  sequence-rules.ts   the rules: read, judge (pure), load the facts
  engine.ts           checks them in resumePendingExecution; waitUntil()
  validate.ts         refuses bad hours / lists on activation
  templates.ts        the follow-up starter
src/lib/cron/auth.ts  who may call the cron endpoints
src/components/automations/sequence-rules-card.tsx
supabase/migrations/076_cron_secret.sql
```
