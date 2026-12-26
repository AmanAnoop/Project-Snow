-- 270: the suggested price per person on an event is saved.
--
-- What the officer suggests each person pays, shown on the event page. It is
-- information only: it never creates a charge. The event's own access rules
-- cover it. Additive, safe to run twice.

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS suggested_price numeric(10, 2)
  CONSTRAINT events_suggested_price_range CHECK (suggested_price >= 0 AND suggested_price <= 100000);

COMMENT ON COLUMN public.events.suggested_price IS
  'Suggested price per person in dollars. Information only, never a charge.';
