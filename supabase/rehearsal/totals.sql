-- Totals for each chapter. They must be the same before and after.
SELECT o.name, t.what, t.value
FROM organizations o CROSS JOIN LATERAL (VALUES
  ('members', (SELECT count(*)::numeric FROM org_members x WHERE x.org_id = o.id)),
  ('roster', (SELECT count(*) FROM member_profiles x WHERE x.org_id = o.id)),
  ('charges', (SELECT count(*) FROM payments x WHERE x.org_id = o.id)),
  ('charged', (SELECT sum(x.amount) FROM payments x WHERE x.org_id = o.id)),
  ('late fees', (SELECT sum(x.late_fee) FROM payments x WHERE x.org_id = o.id)),
  ('paid', (SELECT sum(x.paid_amount) FROM payments x WHERE x.org_id = o.id)),
  ('rent charged', (SELECT sum(x.amount) FROM payments x WHERE x.org_id = o.id AND x.rent_period IS NOT NULL)),
  ('points', (SELECT sum(CASE x.entry_type WHEN 'deduction' THEN -x.points ELSE x.points END) FROM member_point_entries x WHERE x.org_id = o.id)),
  ('point requests waiting', (SELECT count(*) FROM point_requests x WHERE x.org_id = o.id AND x.status = 'pending')),
  ('evaluations', (SELECT count(*) FROM pnm_evaluations x JOIN pnm_leads l ON l.id = x.pnm_id WHERE l.org_id = o.id)),
  ('documents', (SELECT count(*) FROM documents x WHERE x.org_id = o.id)),
  ('older document versions', (SELECT count(*) FROM document_versions x JOIN documents d ON d.id = x.document_id WHERE d.org_id = o.id)),
  ('photos', (SELECT count(*) FROM photos x WHERE x.org_id = o.id)),
  ('files', (SELECT count(*) FROM storage.objects x WHERE x.name LIKE o.id || '/%')),
  ('reimbursements', (SELECT sum(x.amount) FROM reimbursements x WHERE x.org_id = o.id))
) AS t(what, value)
ORDER BY o.name, t.what;
