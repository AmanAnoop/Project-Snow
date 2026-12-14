-- 077: RLS performance advisor fixes. Generated from the catalog so every
-- flagged object is covered without copying definitions by hand.
-- Re-runnable: each step skips what is already done. Access is unchanged.
--
-- 1. auth_rls_initplan: `auth.uid()` / `auth.jwt()` / `auth.role()` in a policy
--    run once per row. Wrapped as `(select auth.uid())` they run once per query.
-- 2. multiple_permissive_policies: permissive policies for the same table,
--    command and roles are OR-ed together by Postgres anyway, so merging them
--    into one policy gives the same access with one evaluation.
--    Only exact groups are merged (same command, same roles, none of them
--    FOR ALL). Groups that mix FOR ALL with a specific command are left as
--    they are and listed in PLAN.md.
-- 3. unindexed_foreign_keys: an index for every foreign key without one.
-- 4. rls_enabled_no_policy: tables only the service role uses get an explicit
--    "nobody through the API" policy and a comment saying so.

-- ── 1. Wrap auth.* calls ─────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION pg_temp.wrap_auth_calls(expr text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v text := expr;
  fn text;
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  FOREACH fn IN ARRAY ARRAY['uid', 'jwt', 'role'] LOOP
    -- Protect calls that are already wrapped (how Postgres prints them).
    v := replace(v, format('( SELECT auth.%s() AS %s)', fn, fn), format('@@WRAPPED_%s@@', fn));
    v := replace(v, format('auth.%s()', fn), format('(select auth.%s())', fn));
    v := replace(v, format('@@WRAPPED_%s@@', fn), format('(select auth.%s())', fn));
  END LOOP;
  RETURN v;
END;
$$;

DO $$
DECLARE
  pol record;
  v_using text;
  v_check text;
  v_sql text;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (coalesce(qual, '') ~ 'auth\.(uid|jwt|role)\(\)' OR coalesce(with_check, '') ~ 'auth\.(uid|jwt|role)\(\)')
  LOOP
    v_using := pg_temp.wrap_auth_calls(pol.qual);
    v_check := pg_temp.wrap_auth_calls(pol.with_check);
    IF v_using IS NOT DISTINCT FROM pol.qual AND v_check IS NOT DISTINCT FROM pol.with_check THEN
      CONTINUE;
    END IF;
    v_sql := format('ALTER POLICY %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
    IF v_using IS NOT NULL THEN v_sql := v_sql || format(' USING (%s)', v_using); END IF;
    IF v_check IS NOT NULL THEN v_sql := v_sql || format(' WITH CHECK (%s)', v_check); END IF;
    EXECUTE v_sql;
  END LOOP;
END;
$$;

-- ── 2. Merge overlapping permissive policies ─────────────────────────────

DO $$
DECLARE
  grp record;
  pol record;
  v_using text;
  v_check text;
  v_name text;
  v_sql text;
  v_ok boolean;
BEGIN
  FOR grp IN
    SELECT tablename, cmd, roles, count(*) AS n
    FROM pg_policies
    WHERE schemaname = 'public'
      AND permissive = 'PERMISSIVE'
      AND cmd <> 'ALL'
    GROUP BY tablename, cmd, roles
    HAVING count(*) > 1
  LOOP
    v_using := NULL;
    v_check := NULL;
    v_ok := true;

    FOR pol IN
      SELECT policyname, qual, with_check
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = grp.tablename
        AND cmd = grp.cmd AND roles = grp.roles AND permissive = 'PERMISSIVE'
      ORDER BY policyname
    LOOP
      -- Every policy in the group must state what it allows; otherwise skip.
      IF grp.cmd IN ('SELECT', 'DELETE', 'UPDATE') AND pol.qual IS NULL THEN v_ok := false; END IF;
      IF grp.cmd = 'INSERT' AND pol.with_check IS NULL THEN v_ok := false; END IF;

      IF pol.qual IS NOT NULL THEN
        v_using := coalesce(v_using || ' OR ', '') || '(' || pol.qual || ')';
      END IF;
      IF grp.cmd IN ('INSERT', 'UPDATE') THEN
        -- For UPDATE a policy with no WITH CHECK checks the new row with USING.
        v_check := coalesce(v_check || ' OR ', '') || '(' || coalesce(pol.with_check, pol.qual) || ')';
      END IF;
    END LOOP;

    CONTINUE WHEN NOT v_ok;

    v_name := left(grp.tablename || '_' || lower(grp.cmd) || '_merged', 63);
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = grp.tablename AND policyname = v_name) THEN
      CONTINUE;
    END IF;

    v_sql := format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR %s TO %s',
      v_name, grp.tablename, grp.cmd,
      (SELECT string_agg(CASE WHEN r = 'public' THEN 'public' ELSE quote_ident(r) END, ', ') FROM unnest(grp.roles) r));
    IF grp.cmd IN ('SELECT', 'DELETE', 'UPDATE') THEN v_sql := v_sql || format(' USING (%s)', v_using); END IF;
    IF grp.cmd IN ('INSERT', 'UPDATE') THEN v_sql := v_sql || format(' WITH CHECK (%s)', v_check); END IF;

    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = grp.tablename
        AND cmd = grp.cmd AND roles = grp.roles AND permissive = 'PERMISSIVE'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, grp.tablename);
    END LOOP;
    EXECUTE v_sql;
  END LOOP;
END;
$$;

-- ── 3. Index every foreign key ───────────────────────────────────────────

DO $$
DECLARE
  fk record;
  v_cols text;
  v_name text;
BEGIN
  FOR fk IN
    SELECT c.conrelid, c.conname, c.conkey, rel.relname
    FROM pg_constraint c
    JOIN pg_class rel ON rel.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = rel.relnamespace
    WHERE c.contype = 'f'
      AND n.nspname = 'public'
      AND NOT EXISTS (
        SELECT 1 FROM pg_index i
        WHERE i.indrelid = c.conrelid
          AND (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] @> c.conkey
          AND (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] <@ c.conkey
      )
  LOOP
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.ord)
    INTO v_cols
    FROM unnest(fk.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = fk.conrelid AND a.attnum = k.attnum;

    v_name := left('idx_fk_' || fk.relname || '_' || replace(replace(v_cols, '"', ''), ', ', '_'), 63);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (%s)', v_name, fk.relname, v_cols);
  END LOOP;
END;
$$;

-- ── 4. Service-role-only tables ──────────────────────────────────────────

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_usage_daily', 'plaid_connections', 'platform_impersonation_sessions',
                           'platform_settings', 'sms_opt_outs', 'sms_usage_daily', 'stripe_webhook_events']
  LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_no_api_access') THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)',
        t || '_no_api_access', t);
    END IF;
    EXECUTE format(
      'COMMENT ON TABLE public.%I IS %L', t,
      'Server only: read and written with the service role key. No API access for signed-in or anonymous users (policy ' || t || '_no_api_access).');
  END LOOP;
END;
$$;
