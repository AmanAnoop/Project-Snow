-- Lists rent charges with the months each one covers. Read-only. Used by run.sh before the newer migrations.
WITH rent AS (
  SELECT p.id, p.org_id, p.member_id, p.housing_assignment_id, p.rent_period, p.amount, p.paid_amount, p.status::text AS status, p.due_date, p.notes, p.created_at,
    p.rent_period LIKE 'term:%' AS is_term,
    CASE
      WHEN p.rent_period ~ '^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$' THEN make_date(left(p.rent_period, 4)::int, right(p.rent_period, 2)::int, 1)
      WHEN p.rent_period ~ '^term:(?!0000)[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' THEN
        CASE WHEN substr(p.rent_period, 14, 2)::int <= extract(day FROM make_date(substr(p.rent_period, 6, 4)::int, substr(p.rent_period, 11, 2)::int, 1) + interval '1 month - 1 day')
          THEN make_date(substr(p.rent_period, 6, 4)::int, substr(p.rent_period, 11, 2)::int, substr(p.rent_period, 14, 2)::int) END
    END AS first_day
  FROM public.payments p
  WHERE p.rent_period IS NOT NULL
), run AS (
  SELECT l.org_id, l.created_at, l.metadata -> 'term' ->> 'start' AS starts, l.metadata -> 'term' ->> 'label' AS label,
    CASE WHEN l.metadata -> 'term' ->> 'end' ~ '^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' THEN
      CASE WHEN substr(l.metadata -> 'term' ->> 'end', 9, 2)::int
          <= extract(day FROM make_date(left(l.metadata -> 'term' ->> 'end', 4)::int, substr(l.metadata -> 'term' ->> 'end', 6, 2)::int, 1) + interval '1 month - 1 day')
        THEN make_date(left(l.metadata -> 'term' ->> 'end', 4)::int, substr(l.metadata -> 'term' ->> 'end', 6, 2)::int, substr(l.metadata -> 'term' ->> 'end', 9, 2)::int) END
    END AS ends
  FROM public.audit_logs l
  WHERE l.action = 'housing_rent_charges_created' AND l.metadata ->> 'created' IS DISTINCT FROM '0'
), bill AS (
  SELECT r.*, o.name AS chapter, m.full_name AS person, m.id AS person_id, m.org_id AS person_org, a.id AS stay_id, a.member_id AS stay_member, a.org_id AS stay_org,
    a.move_in, a.move_out, a.rent_amount AS set_price, a.rent_period AS stay_period, hr.room_number, hr.monthly_rent,
    make_date(extract(year FROM r.first_day)::int, CASE WHEN extract(month FROM r.first_day) <= 5 THEN 5 WHEN extract(month FROM r.first_day) <= 7 THEN 7 ELSE 12 END, 1) AS semester_last,
    own.runs, own.ends_b, own.ends_c, own.term_end, own.names_b, other.other_ends
  FROM rent r
  LEFT JOIN public.organizations o ON o.id = r.org_id
  LEFT JOIN public.member_profiles m ON m.id = r.member_id
  LEFT JOIN public.housing_assignments a ON a.id = r.housing_assignment_id
  LEFT JOIN public.housing_rooms hr ON hr.id = a.room_id
  LEFT JOIN LATERAL (
    SELECT count(*) AS runs, count(DISTINCT x.ends) AS ends_b,
      count(*) FILTER (WHERE x.ends IS NULL OR x.ends < r.first_day OR x.ends >= date_trunc('month', r.first_day::timestamp) + interval '12 months') AS ends_c,
      max(x.ends) AS term_end, bool_and(coalesce(x.label, '') <> '' AND strpos(coalesce(r.notes, ''), x.label) > 0) AS names_b
    FROM run x
    WHERE r.is_term AND x.org_id = r.org_id AND x.starts = r.first_day::text AND x.created_at BETWEEN r.created_at AND r.created_at + interval '2 minutes'
  ) own ON true
  LEFT JOIN LATERAL (
    SELECT string_agg(DISTINCT coalesce(x.ends::text, 'C1 '), ', ') AS other_ends FROM run x
    WHERE r.is_term AND x.org_id = r.org_id AND x.starts = r.first_day::text AND x.created_at NOT BETWEEN r.created_at AND r.created_at + interval '2 minutes'
  ) other ON true
), months AS (
  SELECT b.*,
    CASE WHEN b.first_day IS NULL THEN '{}'::text[] WHEN NOT b.is_term THEN ARRAY[b.rent_period] ELSE ARRAY(
      SELECT to_char(g, 'YYYY-MM') FROM generate_series(date_trunc('month', greatest(b.first_day, CASE WHEN b.set_price IS NULL THEN b.move_in END)::timestamp),
        b.semester_last::timestamp, interval '1 month') g ORDER BY g) END AS months_a,
    CASE WHEN b.is_term AND b.first_day IS NOT NULL AND b.ends_b = 1 AND b.ends_c = 0 THEN ARRAY(
      SELECT to_char(g, 'YYYY-MM') FROM generate_series(date_trunc('month', CASE WHEN b.set_price IS NOT NULL THEN b.first_day ELSE coalesce(b.due_date, b.first_day) END::timestamp),
        date_trunc('month', CASE WHEN b.set_price IS NOT NULL THEN b.term_end ELSE least(b.term_end, coalesce(b.move_out, b.term_end)) END::timestamp), interval '1 month') g ORDER BY g) END AS months_b
  FROM bill b
), noted AS (
  SELECT x.*, array_remove(ARRAY[
    CASE WHEN x.stay_id IS NULL THEN 'C2 ' END,
    CASE WHEN x.stay_member <> x.member_id THEN 'C3 ' END,
    CASE WHEN x.stay_id IS NOT NULL AND x.stay_period IS DISTINCT FROM 'semester' THEN 'C4 ' END,
    CASE WHEN x.runs = 0 THEN 'C5 ' END,
    CASE WHEN x.ends_b > 1 THEN 'C6 ' END,
    CASE WHEN x.ends_c > 0 THEN 'C7 ' END,
    CASE WHEN x.runs > 0 AND NOT x.names_b THEN 'C8 ' END,
    CASE WHEN x.stay_id IS NOT NULL AND x.due_date IS DISTINCT FROM greatest(x.first_day, coalesce(x.move_in, x.first_day))
      THEN 'C9 ' || coalesce(x.due_date::text, 'C10 ') || 'C11 ' || coalesce(x.move_in::text, 'C12 ') END,
    CASE WHEN x.stay_id IS NOT NULL AND x.set_price IS NOT NULL AND x.amount <> x.set_price THEN 'C13 ' || x.amount || 'C14 ' || x.set_price END,
    CASE WHEN x.stay_id IS NOT NULL AND x.set_price IS NULL AND x.monthly_rent IS NULL THEN 'C15 ' END,
    CASE WHEN x.months_b IS NOT NULL AND x.set_price IS NULL AND x.amount <> x.monthly_rent * cardinality(x.months_b)
      THEN 'C13 ' || x.amount || 'C16 ' || cardinality(x.months_b) || 'C17 ' || x.monthly_rent * cardinality(x.months_b) END,
    CASE WHEN cardinality(x.months_a) = 0 THEN 'C18 ' END,
    CASE WHEN cardinality(x.months_b) = 0 THEN 'C19 ' END,
    CASE WHEN cardinality(x.months_b) > 0 AND NOT x.months_a <@ x.months_b THEN 'C20 ' END
  ], NULL) AS notes_b
  FROM months x
), shared AS (
  SELECT x.id, string_agg(DISTINCT mo.month, ', ') FILTER (WHERE mo.exact) AS exact, string_agg(DISTINCT mo.month, ', ') FILTER (WHERE NOT mo.exact) AS pairs_b,
    string_agg(DISTINCT mo.other_id::text, ', ') AS other_bills
  FROM noted x
  JOIN LATERAL (
    SELECT mine.month, y.id AS other_id, mine.exact AND theirs.exact AS exact
    FROM noted y
    CROSS JOIN LATERAL (
      SELECT u.month, NOT x.is_term OR cardinality(x.notes_b) = 0 AS exact FROM unnest(CASE WHEN x.is_term AND cardinality(x.notes_b) = 0 THEN x.months_b ELSE x.months_a END) AS u(month)
      UNION SELECT to_char(g, 'YYYY-MM'), false FROM generate_series(x.first_day::timestamp, x.first_day + interval '11 months', interval '1 month') g WHERE x.is_term AND cardinality(x.notes_b) > 0
    ) mine
    CROSS JOIN LATERAL (
      SELECT u.month, NOT y.is_term OR cardinality(y.notes_b) = 0 AS exact FROM unnest(CASE WHEN y.is_term AND cardinality(y.notes_b) = 0 THEN y.months_b ELSE y.months_a END) AS u(month)
      UNION SELECT to_char(g, 'YYYY-MM'), false FROM generate_series(y.first_day::timestamp, y.first_day + interval '11 months', interval '1 month') g WHERE y.is_term AND cardinality(y.notes_b) > 0
    ) theirs
    WHERE y.member_id = x.member_id AND y.id <> x.id AND x.first_day IS NOT NULL AND y.first_day IS NOT NULL AND mine.month = theirs.month
  ) mo ON true
  GROUP BY x.id
), listed AS (
  SELECT x.*, array_remove(ARRAY[
    CASE WHEN x.first_day IS NULL THEN 'C21 ' || x.rent_period || 'C22 ' END,
    CASE WHEN x.member_id IS NULL THEN 'C23 ' END,
    CASE WHEN x.member_id IS NOT NULL AND x.person_id IS NULL THEN 'C24 ' END,
    CASE WHEN x.person_org <> x.org_id THEN 'C25 ' END,
    CASE WHEN x.stay_org <> x.org_id THEN 'C26 ' END,
    CASE WHEN s.exact IS NOT NULL THEN 'C27 ' || s.exact || 'C28 ' || s.other_bills END
  ], NULL) AS notes_a,
    CASE WHEN s.pairs_b IS NOT NULL AND s.exact IS NULL THEN 'C29 ' || s.other_bills END AS shared_b,
    CASE WHEN NOT x.is_term AND x.stay_id IS NULL THEN 'C2 ' END AS note_c
  FROM noted x LEFT JOIN shared s ON s.id = x.id
)
SELECT
  CASE WHEN cardinality(l.notes_a) > 0 THEN 'group 1' WHEN (l.is_term AND cardinality(l.notes_b) > 0) OR l.shared_b IS NOT NULL OR l.note_c IS NOT NULL THEN 'group 2' ELSE 'group 3' END AS result,
  nullif(concat_ws('; ', nullif(array_to_string(l.notes_a, '; '), ''), l.shared_b, l.note_c, CASE WHEN l.is_term AND l.first_day IS NOT NULL THEN nullif(array_to_string(l.notes_b, '; '), '') END), '') AS marks,
  l.chapter, l.person, l.room_number AS room, l.rent_period AS bill_for, l.notes, l.amount, l.paid_amount AS paid, l.status, l.due_date, l.move_in, l.move_out,
  array_to_string(l.months_b, ', ') AS months_2, array_to_string(l.months_a, ', ') AS months_1,
  l.term_end AS end_of_its_own_run, l.other_ends AS ends_of_other_runs, l.created_at AS billed_at, l.id AS bill_id
FROM listed l
WHERE l.is_term OR cardinality(l.notes_a) > 0 OR l.shared_b IS NOT NULL OR l.note_c IS NOT NULL
ORDER BY 1, l.chapter, l.person, l.created_at, l.id;
