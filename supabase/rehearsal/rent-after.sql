-- Compares the months on rent charges with housing_rent_months. Read-only. Used by run.sh after the newer migrations.
WITH bill AS (
  SELECT p.id, p.org_id, p.member_id, p.rent_period, p.rent_months, p.amount, p.created_at
  FROM public.payments p WHERE p.rent_period IS NOT NULL OR p.rent_months IS NOT NULL
), covered AS (
  SELECT DISTINCT b.id, b.org_id, b.member_id, m.month FROM bill b CROSS JOIN LATERAL unnest(b.rent_months) AS m(month)
), found AS (
  SELECT 'group 1' AS result, 'A2 ' || string_agg(c.month, ', ' ORDER BY c.month) || 'A3 ' AS marks, c.id AS bill_id, NULL::uuid AS member_id
  FROM covered c WHERE c.member_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.housing_rent_months h WHERE h.member_id = c.member_id AND h.month = c.month)
  GROUP BY c.id
  UNION ALL
  SELECT 'group 1', 'A4 ' || string_agg(h.month, ', ' ORDER BY h.month) || 'A5 ', h.payment_id, h.member_id
  FROM public.housing_rent_months h WHERE NOT EXISTS (SELECT 1 FROM covered c WHERE c.id = h.payment_id AND c.month = h.month)
  GROUP BY h.payment_id, h.member_id
  UNION ALL
  SELECT 'group 1', 'A6 ', h.payment_id, h.member_id
  FROM public.housing_rent_months h JOIN bill b ON b.id = h.payment_id WHERE h.member_id IS DISTINCT FROM b.member_id OR h.org_id IS DISTINCT FROM b.org_id
  GROUP BY h.payment_id, h.member_id
  UNION ALL
  SELECT 'group 1', 'A7 ' || h.month, min(h.payment_id::text)::uuid, h.member_id
  FROM public.housing_rent_months h GROUP BY h.member_id, h.month HAVING count(*) > 1
  UNION ALL
  SELECT 'group 1', 'A8 ', b.id, NULL FROM bill b WHERE EXISTS (SELECT 1 FROM unnest(b.rent_months) m WHERE m IS NULL OR m !~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
  UNION ALL
  SELECT 'group 1', 'A9 ', b.id, NULL
  FROM bill b WHERE coalesce(cardinality(b.rent_months), 0) = 0 AND NOT EXISTS (SELECT 1 FROM public.housing_rent_checks k WHERE k.payment_id = b.id AND k.confirmed_at IS NULL)
  UNION ALL
  SELECT 'group 1', 'A10 ', b.id, NULL FROM bill b WHERE b.rent_period NOT LIKE 'term:%' AND b.rent_months IS DISTINCT FROM ARRAY[b.rent_period]
  UNION ALL
  SELECT 'group 2', k.reason, k.payment_id, NULL FROM public.housing_rent_checks k WHERE k.confirmed_at IS NULL
  UNION ALL
  SELECT 'group 3', string_agg(DISTINCT c.month, ', ') || 'A13 ' || string_agg(DISTINCT other.id::text, ', '), c.id, NULL
  FROM covered c JOIN covered other ON other.member_id = c.member_id AND other.month = c.month AND other.id <> c.id GROUP BY c.id
)
SELECT f.result, f.marks, o.name AS chapter, m.full_name AS person, b.rent_period AS bill_for, b.amount, array_to_string(b.rent_months, ', ') AS months_on_the_bill,
  (SELECT string_agg(h.month, ', ' ORDER BY h.month) FROM public.housing_rent_months h WHERE h.payment_id = f.bill_id) AS months_it_holds, b.created_at AS billed_at, f.bill_id
FROM found f
LEFT JOIN bill b ON b.id = f.bill_id
LEFT JOIN public.organizations o ON o.id = b.org_id
LEFT JOIN public.member_profiles m ON m.id = coalesce(f.member_id, b.member_id)
ORDER BY f.result, o.name, m.full_name, b.created_at, f.bill_id;
