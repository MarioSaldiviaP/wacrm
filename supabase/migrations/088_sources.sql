-- ============================================================
-- 088: the medium an account puts forward
--
-- People come in through three systems (inbound, outbound and what goes
-- out on its own), each with its media (src/lib/contacts/media.ts). An
-- account can put one medium forward, the one its business lives on, and
-- that one is then followed on its own next to the three.
--
-- RLS: no change needed. `accounts_update` (017) already leaves this to
-- owners and admins.
--
-- Additive. Apply it BEFORE the code that reads the column.
-- ============================================================

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS own_medium text
  CHECK (own_medium ~ '^[a-z]{2,20}$');
