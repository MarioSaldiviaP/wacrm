-- ============================================================
-- 086: why a sale doesn't close
--
-- `customer_care.no_buy_reason` says why a customer stopped buying. This
-- is the same for whoever hasn't bought yet: the team picks it when it
-- marks a deal as lost, and the assistant writes it down when the person
-- says it, even while the deal is still open.
--
-- Additive.
-- ============================================================

ALTER TABLE deals ADD COLUMN IF NOT EXISTS lost_reason text
  CHECK (char_length(lost_reason) BETWEEN 1 AND 60);
