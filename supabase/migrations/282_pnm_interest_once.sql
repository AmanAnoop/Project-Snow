-- One recruit per person from the public interest form.
-- A second sign-up with the same email or phone updates the first one.
-- The visitor is not signed in, so an earlier record is only added to: blank
-- answers are filled and new interests joined. Names, stages, notes and saved
-- answers stay as they are, and texting is allowed only for the number on file.
-- Safe to run again.

CREATE OR REPLACE FUNCTION public.submit_pnm_interest(p_org_id uuid, p_lead jsonb)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_email text := lower(nullif(btrim(p_lead->>'email'), ''));
  v_phone text := nullif(btrim(p_lead->>'phone'), '');
  -- Compare the last ten digits, so "+1 (555) 010-0000" is "555-010-0000".
  v_digits text := right(regexp_replace(coalesce(p_lead->>'phone', ''), '\D', '', 'g'), 10);
  v_interests text[] := ARRAY(SELECT jsonb_array_elements_text(coalesce(p_lead->'interests', '[]'::jsonb)));
  v_consent boolean := coalesce((p_lead->>'communication_consent')::boolean, false);
  v_id uuid;
BEGIN
  IF length(v_digits) < 7 THEN v_digits := NULL; END IF;

  -- Two sign-ups for one chapter at the same moment take turns.
  PERFORM pg_advisory_xact_lock(hashtextextended('pnm_interest:' || p_org_id::text, 0));

  -- An email match wins over a phone match, then the oldest record.
  SELECT id INTO v_id FROM public.pnm_leads
  WHERE org_id = p_org_id
    AND (lower(btrim(email)) = v_email
      OR right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = v_digits)
  ORDER BY (lower(btrim(email)) = v_email) IS TRUE DESC, created_at, id
  LIMIT 1;

  IF v_id IS NULL THEN
    INSERT INTO public.pnm_leads (org_id, full_name, email, phone, instagram_handle, class_year, major, hometown,
      referral_source, active_member_connection, interests, communication_consent, consent_timestamp, consent_source, campaign)
    VALUES (p_org_id, p_lead->>'full_name', nullif(btrim(p_lead->>'email'), ''), v_phone, p_lead->>'instagram_handle',
      p_lead->>'class_year', p_lead->>'major', p_lead->>'hometown', p_lead->>'referral_source',
      p_lead->>'active_member_connection', v_interests, v_consent,
      CASE WHEN v_consent THEN now() END, CASE WHEN v_consent THEN 'interest_form' END, p_lead->>'campaign')
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;

  -- Consent counts only when the number typed now is the number texts go to.
  v_consent := v_consent AND v_digits IS NOT NULL;

  UPDATE public.pnm_leads l SET
    email = coalesce(nullif(l.email, ''), nullif(btrim(p_lead->>'email'), '')),
    phone = coalesce(nullif(l.phone, ''), v_phone),
    instagram_handle = coalesce(nullif(l.instagram_handle, ''), p_lead->>'instagram_handle'),
    class_year = coalesce(nullif(l.class_year, ''), p_lead->>'class_year'),
    major = coalesce(nullif(l.major, ''), p_lead->>'major'),
    hometown = coalesce(nullif(l.hometown, ''), p_lead->>'hometown'),
    referral_source = coalesce(nullif(l.referral_source, ''), p_lead->>'referral_source'),
    active_member_connection = coalesce(nullif(l.active_member_connection, ''), p_lead->>'active_member_connection'),
    campaign = coalesce(nullif(l.campaign, ''), p_lead->>'campaign'),
    interests = coalesce(l.interests, '{}') || ARRAY(
      SELECT i FROM unnest(v_interests) AS i WHERE NOT i = ANY (coalesce(l.interests, '{}'))),
    communication_consent = coalesce(l.communication_consent, false)
      OR (v_consent AND right(regexp_replace(coalesce(nullif(l.phone, ''), v_phone), '\D', '', 'g'), 10) = v_digits),
    consent_timestamp = CASE WHEN NOT coalesce(l.communication_consent, false) AND v_consent
      AND right(regexp_replace(coalesce(nullif(l.phone, ''), v_phone), '\D', '', 'g'), 10) = v_digits
      THEN now() ELSE l.consent_timestamp END,
    consent_source = CASE WHEN NOT coalesce(l.communication_consent, false) AND v_consent
      AND right(regexp_replace(coalesce(nullif(l.phone, ''), v_phone), '\D', '', 'g'), 10) = v_digits
      THEN 'interest_form' ELSE l.consent_source END
  WHERE l.id = v_id;

  RETURN v_id;
END;
$$;

-- Only the server calls it, after it has checked the chapter's public link.
REVOKE ALL ON FUNCTION public.submit_pnm_interest(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_pnm_interest(uuid, jsonb) TO service_role;
