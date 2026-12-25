-- ============================================================
-- 089: what somebody does in their business
--
-- With their name, their email and a phone it is all it takes to make a
-- reader of a call sheet a user of the system. They write it themselves
-- on their panel.
--
-- Additive. Apply it after 084 and BEFORE the code that reads the column.
-- It can run again.
-- ============================================================

ALTER TABLE sheet_people ADD COLUMN IF NOT EXISTS job text CHECK (length(job) <= 120);
