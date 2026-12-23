-- 212: Safe roster import with a preview and an undo.
--
-- Before: /api/members/import copied `role` and `status` straight from the
-- file, gave every row without an email the same kind of placeholder address,
-- never checked for people already on the roster, and re-added removed people.
--
-- After: one database step plans the import (and, when asked, saves it):
--   * everyone is added as a general member with an active roster entry;
--   * rows without a usable email are skipped and listed, never given a
--     placeholder;
--   * repeats inside the file and people already on the roster are skipped;
--   * people who were removed from the chapter are skipped and listed;
--   * the whole save is one transaction and is recorded as a batch that can be
--     undone for 7 days. Undo marks untouched, unclaimed rows as removed. It
--     never deletes anything, and importing the same people again brings those
--     rows back.
--
-- Safe to run twice.

-- Roster editors: the roles that `can(role, "edit_roster")` allows in
-- lib/permissions.ts. Replace with has_permission() once the permission
-- foundation lands.
CREATE OR REPLACE FUNCTION public.is_roster_editor(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.org_members om
    WHERE om.org_id = p_org_id
      AND om.user_id = (SELECT auth.uid())
      AND om.status::text NOT IN ('removed', 'pending_invite')
      AND om.role IN ('owner', 'president', 'vice_president', 'secretary',
                      'captain', 'co_captain', 'coach')
  );
$$;

CREATE TABLE IF NOT EXISTS public.roster_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  added_ids uuid[] NOT NULL DEFAULT '{}',
  restored_ids uuid[] NOT NULL DEFAULT '{}',
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  undone_at timestamptz,
  undone_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  undone_ids uuid[] NOT NULL DEFAULT '{}'
);
ALTER TABLE public.roster_import_batches ADD COLUMN IF NOT EXISTS undone_ids uuid[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_roster_import_batches_org
  ON public.roster_import_batches (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_roster_import_batches_created_by
  ON public.roster_import_batches (created_by);
CREATE INDEX IF NOT EXISTS idx_roster_import_batches_undone_by
  ON public.roster_import_batches (undone_by);

ALTER TABLE public.roster_import_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS roster_import_batches_editor_select ON public.roster_import_batches;
CREATE POLICY roster_import_batches_editor_select ON public.roster_import_batches
  FOR SELECT TO authenticated
  USING (public.is_roster_editor(org_id));

-- Writes only through the functions below.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.roster_import_batches FROM anon, authenticated;

-- Plans, and with p_commit saves, a roster import.
-- p_rows: [{ "full_name", "email", "phone", "class_year", "major",
--            "hometown", "graduation_year" }, ...]
-- Returns { "batch_id", "counts": {...}, "rows": [{ "index", "full_name",
--           "email", "outcome", "reason" }] }.
-- Outcomes: add, restore, skip_missing_email, skip_duplicate_in_file,
--           skip_on_roster, skip_removed, skip_missing_name.
CREATE OR REPLACE FUNCTION public.import_roster(
  p_org_id uuid,
  p_rows jsonb,
  p_commit boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_row jsonb;
  v_idx int := 0;
  v_name text;
  v_email text;
  v_phone text;
  v_class text;
  v_major text;
  v_hometown text;
  v_grad int;
  v_seen text[] := '{}';
  v_existing record;
  v_outcome text;
  v_reason text;
  v_result jsonb := '[]'::jsonb;
  v_added uuid[] := '{}';
  v_restored uuid[] := '{}';
  v_new_id uuid;
  v_batch uuid;
  v_counts jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_roster_editor(p_org_id) THEN
    RAISE EXCEPTION 'Only officers who manage the roster can import members'
      USING ERRCODE = '42501';
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'No rows to import' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_rows) > 2000 THEN
    RAISE EXCEPTION 'Import at most 2000 rows at a time' USING ERRCODE = '22023';
  END IF;

  -- One import per chapter at a time, so a double click cannot add people twice.
  PERFORM pg_advisory_xact_lock(hashtextextended('roster_import:' || p_org_id::text, 0));

  FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows)
  LOOP
    v_idx := v_idx + 1;
    v_outcome := NULL;
    v_reason := NULL;
    v_existing := NULL;

    -- Plain text only: no control characters, trimmed, bounded.
    v_name := left(btrim(regexp_replace(coalesce(v_row->>'full_name', ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 200);
    v_email := lower(left(btrim(regexp_replace(coalesce(v_row->>'email', ''), '[[:cntrl:][:space:]]+', '', 'g')), 254));
    v_phone := nullif(left(btrim(regexp_replace(coalesce(v_row->>'phone', ''), '[[:cntrl:]]+', '', 'g')), 40), '');
    v_class := nullif(left(btrim(regexp_replace(coalesce(v_row->>'class_year', ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 40), '');
    v_major := nullif(left(btrim(regexp_replace(coalesce(v_row->>'major', ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 120), '');
    v_hometown := nullif(left(btrim(regexp_replace(coalesce(v_row->>'hometown', ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 120), '');
    v_grad := CASE
      WHEN coalesce(v_row->>'graduation_year', '') ~ '^\s*(19|20)[0-9]{2}\s*$'
        THEN btrim(v_row->>'graduation_year')::int
    END;

    IF v_email = '' OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' THEN
      v_outcome := 'skip_missing_email';
      v_reason := 'Needs an email address';
    ELSIF v_name = '' THEN
      v_outcome := 'skip_missing_name';
      v_reason := 'Needs a name';
    ELSIF v_email = ANY (v_seen) THEN
      v_outcome := 'skip_duplicate_in_file';
      v_reason := 'Listed more than once in this file';
    ELSE
      -- Prefer a live roster row; otherwise a removed one.
      SELECT mp.id, mp.user_id, mp.membership_status::text AS status
        INTO v_existing
      FROM public.member_profiles mp
      WHERE mp.org_id = p_org_id AND lower(mp.email) = v_email
      ORDER BY (mp.membership_status::text = 'removed'), mp.created_at
      LIMIT 1;

      IF v_existing.id IS NOT NULL AND v_existing.status <> 'removed' THEN
        v_outcome := 'skip_on_roster';
        v_reason := 'Already on the roster';
      ELSIF v_existing.id IS NOT NULL AND v_existing.user_id IS NULL AND EXISTS (
        -- Only rows the undo itself took off, untouched since.
        SELECT 1 FROM public.roster_import_batches b
        JOIN public.member_profiles mp ON mp.id = v_existing.id
        WHERE b.org_id = p_org_id AND b.undone_at IS NOT NULL
          AND v_existing.id = ANY (b.undone_ids)
          AND mp.updated_at <= b.undone_at + interval '1 minute'
      ) THEN
        -- Taken off the roster by undoing an earlier import: bring it back.
        v_outcome := 'restore';
      ELSIF v_existing.id IS NOT NULL OR EXISTS (
        SELECT 1 FROM public.org_members om
        JOIN auth.users u ON u.id = om.user_id
        WHERE om.org_id = p_org_id AND om.status::text = 'removed'
          AND lower(u.email) = v_email
      ) THEN
        v_outcome := 'skip_removed';
        v_reason := 'Was removed from the chapter. Add them back by hand if that was a mistake.';
      ELSE
        v_outcome := 'add';
      END IF;
    END IF;

    IF v_email <> '' THEN
      v_seen := v_seen || v_email;
    END IF;

    IF p_commit AND v_outcome = 'add' THEN
      INSERT INTO public.member_profiles (
        org_id, full_name, email, phone, class_year, major, hometown,
        graduation_year, role, membership_status
      ) VALUES (
        p_org_id, v_name, v_email, v_phone, v_class, v_major, v_hometown,
        v_grad, 'general_member', 'active'
      )
      RETURNING id INTO v_new_id;
      v_added := v_added || v_new_id;
    ELSIF p_commit AND v_outcome = 'restore' THEN
      UPDATE public.member_profiles
         SET membership_status = 'active', role = 'general_member'
       WHERE id = v_existing.id;
      v_restored := v_restored || v_existing.id;
    END IF;

    v_result := v_result || jsonb_build_object(
      'index', v_idx,
      'full_name', v_name,
      'email', v_email,
      'outcome', v_outcome,
      'reason', v_reason
    );
  END LOOP;

  SELECT jsonb_object_agg(o, n) INTO v_counts
  FROM (
    SELECT r->>'outcome' AS o, count(*) AS n
    FROM jsonb_array_elements(v_result) r
    GROUP BY 1
  ) c;
  v_counts := coalesce(v_counts, '{}'::jsonb);

  IF p_commit AND (cardinality(v_added) > 0 OR cardinality(v_restored) > 0) THEN
    INSERT INTO public.roster_import_batches (org_id, created_by, added_ids, restored_ids, summary)
    VALUES (p_org_id, v_uid, v_added, v_restored, v_counts)
    RETURNING id INTO v_batch;

    INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
    VALUES (p_org_id, v_uid, 'roster_csv_import', 'roster_import_batches', v_batch::text,
            jsonb_build_object('added', cardinality(v_added), 'restored', cardinality(v_restored), 'counts', v_counts));
  END IF;

  RETURN jsonb_build_object(
    'batch_id', v_batch,
    'committed', p_commit,
    'counts', v_counts,
    'rows', v_result
  );
END;
$$;

-- Undoes an import from the last 7 days. Rows someone has since claimed by
-- joining, or that an officer has edited, are left alone and listed.
CREATE OR REPLACE FUNCTION public.undo_roster_import(p_batch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_batch public.roster_import_batches%ROWTYPE;
  v_undone uuid[];
  v_kept uuid[];
BEGIN
  SELECT * INTO v_batch FROM public.roster_import_batches WHERE id = p_batch_id FOR UPDATE;
  IF v_batch.id IS NULL OR v_uid IS NULL OR NOT public.is_roster_editor(v_batch.org_id) THEN
    RAISE EXCEPTION 'Import not found' USING ERRCODE = '42501';
  END IF;
  IF v_batch.undone_at IS NOT NULL THEN
    RAISE EXCEPTION 'This import was already undone' USING ERRCODE = '22023';
  END IF;
  IF v_batch.created_at < now() - interval '7 days' THEN
    RAISE EXCEPTION 'Imports can only be undone for 7 days' USING ERRCODE = '22023';
  END IF;

  WITH touched AS (
    UPDATE public.member_profiles mp
       SET membership_status = 'removed'
     WHERE mp.org_id = v_batch.org_id
       AND mp.id = ANY (v_batch.added_ids || v_batch.restored_ids)
       AND mp.user_id IS NULL
       AND mp.membership_status::text = 'active'
       AND mp.role = 'general_member'
       AND mp.updated_at <= v_batch.created_at + interval '1 minute'
    RETURNING mp.id
  )
  SELECT coalesce(array_agg(id), '{}') INTO v_undone FROM touched;

  SELECT coalesce(array_agg(x), '{}') INTO v_kept
  FROM unnest(v_batch.added_ids || v_batch.restored_ids) x
  WHERE NOT (x = ANY (v_undone));

  UPDATE public.roster_import_batches
     SET undone_at = now(), undone_by = v_uid, undone_ids = v_undone
   WHERE id = v_batch.id;

  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (v_batch.org_id, v_uid, 'roster_csv_import_undone', 'roster_import_batches', v_batch.id::text,
          jsonb_build_object('undone', cardinality(v_undone), 'kept', cardinality(v_kept)));

  RETURN jsonb_build_object('undone', cardinality(v_undone), 'kept', cardinality(v_kept), 'kept_ids', to_jsonb(v_kept));
END;
$$;

REVOKE ALL ON FUNCTION public.is_roster_editor(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.import_roster(uuid, jsonb, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.undo_roster_import(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_roster_editor(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.import_roster(uuid, jsonb, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.undo_roster_import(uuid) TO authenticated;
