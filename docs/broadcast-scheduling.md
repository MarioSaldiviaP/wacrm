# Scheduled broadcasts (wsp-1.9.0)

The broadcast wizard can send now (from the browser tab, as before) or
**schedule** the campaign for a day and time. A scheduled campaign is
sent by the server: nobody needs to have the app open.

## How it works

1. Step 4 of the wizard → «Programar» → date and time (the browser's
   time zone; at least 2 minutes ahead) → «Programar difusión» →
   confirm.
2. The wizard resolves the audience and saves the `broadcasts` row with
   `status = 'scheduled'` and `scheduled_at`, plus one
   `broadcast_recipients` row per contact (`pending`, params frozen).
   Nothing is sent.
3. The automations cron (`/api/automations/cron`, pg_cron every
   5 minutes) calls `startDueScheduledBroadcasts`
   (`src/lib/whatsapp/broadcast-schedule.ts`). For each due campaign it:
   - flips it `scheduled → sending` with one conditional UPDATE (only one
     tick can win);
   - takes the same delivery lock Resume uses;
   - skips pending recipients who should no longer get it (stamped
     `failed`, reason recorded): they carry one of the campaign's excluded
     tags, «Demo de prueba» or «No contactar», or they left the stages it
     was aimed at. Resuming a campaign checks the same;
   - plans the rest like a Resume and delivers them in `after()`.
4. Counts, delivered/read ticks and replies then work as for any
   broadcast.

So a campaign leaves **within 5 minutes after** the chosen time.

## Cancelling

On the broadcast's page, «Cancelar programación» turns it back into a
draft and removes its recipient rows
(`POST /api/whatsapp/broadcast/[id]/cancel`). Once a cron tick has
started it, cancelling answers 409: a WhatsApp message cannot be
recalled.

## Limits

- The header file used is the one saved on the template; a different
  URL typed in step 3 is refused for a scheduled send.
- The audience is frozen when it is scheduled: new contacts who get the
  tag afterwards are not added (people who leave it through an excluded
  tag are skipped, see above).
- Needs the automations cron to be running (see [sequences.md](./sequences.md)).
