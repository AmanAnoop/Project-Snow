-- 084: resolve multiple_permissive_policies where a FOR ALL policy overlaps
-- command-specific ones. Generated from the catalog; access is unchanged.
--
-- Step 1: every permissive FOR ALL policy on a table that also has another
-- permissive policy for an overlapping command is split into one policy per
-- command (SELECT/INSERT/UPDATE/DELETE) with the same expressions — exactly
-- what FOR ALL means.
-- Step 2: permissive policies with the same table, command and roles are
-- OR-ed into one (same method as 077). Postgres ORs permissive policies
-- anyway, so the result is the same access with one evaluation.
-- Re-runnable: step 1 only touches FOR ALL policies, step 2 skips groups of one.

DO $$
DECLARE
  pol record;
  v_roles text;
  v_base text;
BEGIN
  FOR pol IN
    SELECT p.tablename, p.policyname, p.roles, p.qual, p.with_check
    FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND p.permissive = 'PERMISSIVE'
      AND p.cmd = 'ALL'
      AND EXISTS (
        SELECT 1 FROM pg_policies o
        WHERE o.schemaname = 'public' AND o.tablename = p.tablename
          AND o.permissive = 'PERMISSIVE' AND o.policyname <> p.policyname
          AND (o.roles && p.roles OR 'public' = ANY (o.roles) OR 'public' = ANY (p.roles))
      )
  LOOP
    v_roles := (SELECT string_agg(CASE WHEN r = 'public' THEN 'public' ELSE quote_ident(r) END, ', ') FROM unnest(pol.roles) r);
    v_base := left(pol.policyname, 50);
    -- FOR ALL with no WITH CHECK uses USING for new rows too.
    IF pol.qual IS NOT NULL THEN
      EXECUTE format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR SELECT TO %s USING (%s)',
        v_base || '_select', pol.tablename, v_roles, pol.qual);
      EXECUTE format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR DELETE TO %s USING (%s)',
        v_base || '_delete', pol.tablename, v_roles, pol.qual);
    END IF;
    IF coalesce(pol.with_check, pol.qual) IS NOT NULL THEN
      EXECUTE format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR INSERT TO %s WITH CHECK (%s)',
        v_base || '_insert', pol.tablename, v_roles, coalesce(pol.with_check, pol.qual));
    END IF;
    IF pol.qual IS NOT NULL THEN
      EXECUTE format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR UPDATE TO %s USING (%s) WITH CHECK (%s)',
        v_base || '_update', pol.tablename, v_roles, pol.qual, coalesce(pol.with_check, pol.qual));
    END IF;
    EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;
END;
$$;

DO $$
DECLARE
  grp record; pol record;
  v_using text; v_check text; v_name text; v_sql text; v_ok boolean;
BEGIN
  FOR grp IN
    SELECT tablename, cmd, roles, count(*) AS n FROM pg_policies
    WHERE schemaname = 'public' AND permissive = 'PERMISSIVE' AND cmd <> 'ALL'
    GROUP BY tablename, cmd, roles HAVING count(*) > 1
  LOOP
    v_using := NULL; v_check := NULL; v_ok := true;
    FOR pol IN
      SELECT policyname, qual, with_check FROM pg_policies
      WHERE schemaname = 'public' AND tablename = grp.tablename AND cmd = grp.cmd AND roles = grp.roles AND permissive = 'PERMISSIVE'
      ORDER BY policyname
    LOOP
      IF grp.cmd IN ('SELECT', 'DELETE', 'UPDATE') AND pol.qual IS NULL THEN v_ok := false; END IF;
      IF grp.cmd = 'INSERT' AND pol.with_check IS NULL THEN v_ok := false; END IF;
      IF pol.qual IS NOT NULL THEN v_using := coalesce(v_using || ' OR ', '') || '(' || pol.qual || ')'; END IF;
      IF grp.cmd IN ('INSERT', 'UPDATE') THEN
        v_check := coalesce(v_check || ' OR ', '') || '(' || coalesce(pol.with_check, pol.qual) || ')';
      END IF;
    END LOOP;
    CONTINUE WHEN NOT v_ok;
    v_name := left(grp.tablename, 40) || '_' || lower(grp.cmd) || '_merged';
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = grp.tablename AND policyname = v_name) THEN
      v_name := left(grp.tablename, 36) || '_' || lower(grp.cmd) || '_m' || substr(md5(array_to_string(grp.roles, ',')), 1, 6);
    END IF;
    v_sql := format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR %s TO %s', v_name, grp.tablename, grp.cmd,
      (SELECT string_agg(CASE WHEN r = 'public' THEN 'public' ELSE quote_ident(r) END, ', ') FROM unnest(grp.roles) r));
    IF grp.cmd IN ('SELECT', 'DELETE', 'UPDATE') THEN v_sql := v_sql || format(' USING (%s)', v_using); END IF;
    IF grp.cmd IN ('INSERT', 'UPDATE') THEN v_sql := v_sql || format(' WITH CHECK (%s)', v_check); END IF;
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = grp.tablename AND cmd = grp.cmd AND roles = grp.roles AND permissive = 'PERMISSIVE'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, grp.tablename);
    END LOOP;
    EXECUTE v_sql;
  END LOOP;
END;
$$;
