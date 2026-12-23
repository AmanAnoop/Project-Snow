-- 110: card payments are off until someone turns them on, and every chapter
-- collects into its own merchant account.
--
--   * platform_settings.payments_mode  off / test / live for the whole platform
--   * org_payment_settings.mode        off / test / live for one chapter
-- The app uses the more careful of the two. No row means off.
-- "live" is part of the design but locked: payments_live_locked refuses it
-- until a later migration removes that rule on purpose.
-- Additive and safe to run twice.

INSERT INTO public.platform_settings (key, value)
VALUES ('payments_mode', '{"mode": "off"}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.org_payment_settings (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'off',
  -- The $1 test: which account passed it, and when. A new account must pass again.
  rehearsal_account_id text,
  rehearsal_passed_at timestamptz,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT org_payment_settings_mode_check CHECK (mode IN ('off', 'test', 'live')),
  CONSTRAINT payments_live_locked CHECK (mode <> 'live')
);
CREATE INDEX IF NOT EXISTS idx_org_payment_settings_updated_by ON public.org_payment_settings(updated_by);

ALTER TABLE public.org_payment_settings ENABLE ROW LEVEL SECURITY;
-- Written by the server only, after it checks the person's role: the $1 test
-- must not be something a browser can mark as passed.
REVOKE ALL ON public.org_payment_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.org_payment_settings TO authenticated;
GRANT ALL ON public.org_payment_settings TO service_role;
DROP POLICY IF EXISTS org_payment_settings_select ON public.org_payment_settings;
CREATE POLICY org_payment_settings_select ON public.org_payment_settings FOR SELECT TO authenticated
  USING (public.has_permission(org_id, 'manage_payments'));

-- ── One merchant account per chapter ─────────────────────────
-- A trigger rather than only a unique index: the index cannot be built where
-- two chapters already share an account, and this must hold there too.
CREATE OR REPLACE FUNCTION public.one_merchant_account_per_org()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.stripe_account_id IS NULL
     OR (TG_OP = 'UPDATE' AND NEW.stripe_account_id IS NOT DISTINCT FROM OLD.stripe_account_id) THEN
    RETURN NEW;
  END IF;
  -- Two chapters claiming the same account at once wait for each other.
  PERFORM pg_advisory_xact_lock(hashtextextended('merchant:' || NEW.stripe_account_id, 0));
  IF EXISTS (
    SELECT 1 FROM public.organizations o
    WHERE o.stripe_account_id = NEW.stripe_account_id AND o.id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'This payment account already belongs to another chapter.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.one_merchant_account_per_org() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS one_merchant_account_per_org ON public.organizations;
CREATE TRIGGER one_merchant_account_per_org
  BEFORE INSERT OR UPDATE OF stripe_account_id ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.one_merchant_account_per_org();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.organizations WHERE stripe_account_id IS NOT NULL
    GROUP BY stripe_account_id HAVING count(*) > 1
  ) THEN
    RAISE WARNING 'Two chapters share a merchant account. Neither can take card payments until each has its own.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS uq_organizations_stripe_account
      ON public.organizations(stripe_account_id) WHERE stripe_account_id IS NOT NULL;
  END IF;
END;
$$;
