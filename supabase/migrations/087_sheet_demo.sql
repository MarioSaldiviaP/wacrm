-- ============================================================
-- 087: the demo, from a call sheet
--
-- Whoever is inside a sheet can open the CRM with an industry's made-up
-- business in it. They are no user of ours, so they get one just for
-- that: `demo_user`, always the same for the same person.
--
-- Additive. Apply it after 084 and 085, and BEFORE the code that reads
-- the column. It can run again.
-- ============================================================

ALTER TABLE sheet_people ADD COLUMN IF NOT EXISTS demo_user uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE sheet_events DROP CONSTRAINT IF EXISTS sheet_events_kind_check;
ALTER TABLE sheet_events ADD CONSTRAINT sheet_events_kind_check
  CHECK (kind IN ('pin', 'entered', 'listened', 'demo', 'shared', 'answered', 'wants'));

-- Whoever only came to look (see lib/auth/demo-status) never walks out of
-- the demo into an account of their own: leaving one and creating one
-- both end here. The server's own key and the sign-up carry no such mark.
CREATE OR REPLACE FUNCTION refuse_demo_guest() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF auth.jwt() -> 'app_metadata' ? 'demo' THEN
    RAISE EXCEPTION 'A demo guest has no account of their own' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS refuse_demo_guest ON accounts;
CREATE TRIGGER refuse_demo_guest BEFORE INSERT ON accounts FOR EACH ROW EXECUTE FUNCTION refuse_demo_guest();
