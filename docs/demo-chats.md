# Demo chats

Some conversations in the inbox are not prospects: they are the team
trying the system out — writing to the business number from a personal
phone to see what the agent answers. They are worth keeping, because
that is how the agent gets tested. They do not belong in the pipeline,
in a follow-up sequence, in a broadcast or in the working inbox.

Filing a chat as a **demo** (the interface calls it a *test demo*, so it
is not mistaken for the pipeline stage "Demo", which is a prospect who
asked for one) takes it out of all four and keeps it where it can still
be opened.

## Using it

Inbox → open the chat → contact panel on the right → **File as a test
demo**. The panel says what will happen and asks once. To undo: **Take
out of test demos**, same place.

The inbox filter (the "All" menu above the list) has a **Test demos**
entry with the number of chats in it.

## What changes for a demo chat

| Where | What happens |
| --- | --- |
| Pipeline | Its open deals are removed when it is filed. Won and lost deals stay |
| Sales agent | Keeps answering, and keeps logging what it does under Activity. Opens and moves no deals. Its alerts to the team still go out, with "· test demo" after the title |
| Sequences | A run that reaches a wait stops there, with "this is a test demo chat" on its log — whatever the rules of that sequence say |
| Broadcasts | Never part of an audience: not in "everyone", not by tag, not from a CSV. The recipient count shown before sending already leaves them out. Whoever asked not to be contacted is left out the same way |
| Inbox | Out of every list (all, unread, waiting, open…) and into "Test demos" |
| The conversation | Untouched: messages, notes and other tags stay |

Taking a chat back out removes the tag and nothing else. Deals are not
restored; the agent files a new one when the contact qualifies again.

To discard a demo chat for good, delete the contact from Contacts.

## How it is built

A contact is a demo chat when it carries the account's demo tag, which
the app recognises by name in any of its four languages (`Demo de
prueba`, `Test demo`, `Demo de teste`, `테스트 데모`) and creates the
first time someone files a chat. A tag rather than a column: it shows
wherever tags show, it can be put on by hand from any screen with the
same effect on the inbox, sequences, broadcasts and the agent (only the
removal of deals is tied to the button), and it needs no migration.

```
src/lib/contacts/demo-chat.ts            the tag and how it is recognised
src/app/api/contacts/[id]/demo/route.ts  file / take out
src/components/inbox/demo-chat-control.tsx
src/lib/inbox/inbox-filters.ts           the "demo" filter
src/lib/automations/sequence-rules.ts    stop reason `demo_chat`
src/lib/broadcast-audience.ts            always excluded
src/lib/ai/agent/dispatch.ts, execute.ts the agent files no deals
```

When the tags cannot be read, each part does the safe thing for itself:
a sequence does not send, a broadcast fails instead of guessing its
audience, and the agent treats the chat as a normal one.

Not covered: the dashboard's counters still include demo chats.
