-- Made-up rows for the release rehearsal: two chapters that have used the app for a while.
-- Nobody here is real. The ids and dates are fixed, so the lists in expected/ stay the same.
BEGIN;
-- kind: 0 chapter, 1 account, 2 roster, 3 dues item, 4 room, 5 stay in room 1, 6 stay in room 2, 7 charge, 8 anything else
CREATE FUNCTION pg_temp.id(kind int, n int) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('e1000000-000' || kind || '-0000-0000-' || lpad(n::text, 12, '0'))::uuid;
$$;

INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  (pg_temp.id(0, 1), 'Rehearsal One', 'fraternity', 'E1ONE001', 'rehearsal-one'), (pg_temp.id(0, 2), 'Rehearsal Two', 'sorority', 'E1TWO002', 'rehearsal-two');

-- ── People: 1 to 8 in the first chapter, 9 to 12 in the second ──
CREATE TEMP TABLE person (n int, org int, role text, status text);
INSERT INTO person VALUES (1, 1, 'president', 'active'), (2, 1, 'treasurer', 'active'), (3, 1, 'recruitment_chair', 'active'), (4, 1, 'social_chair', 'active'), (5, 1, 'general_member', 'active'),
  (6, 1, 'general_member', 'suspended'), (7, 1, 'general_member', 'removed'), (8, 1, 'standards_chair', 'active'),
  (9, 2, 'president', 'active'), (10, 2, 'secretary', 'active'), (11, 2, 'general_member', 'active'), (12, 2, 'nme_chair', 'suspended');
INSERT INTO auth.users (id, email) SELECT pg_temp.id(1, n), 'person-' || n || '@rehearsal.test' FROM person;
INSERT INTO org_members (org_id, user_id, role, status) SELECT pg_temp.id(0, org), pg_temp.id(1, n), role, status::member_status FROM person;
INSERT INTO member_profiles (id, org_id, user_id, full_name, email, phone) SELECT pg_temp.id(2, n), pg_temp.id(0, org), pg_temp.id(1, n), 'Person ' || n, 'person-' || n || '@rehearsal.test', '+1555010' || lpad(n::text, 4, '0') FROM person;
-- On the roster without an account: the people with rent.
INSERT INTO member_profiles (id, org_id, full_name, email) SELECT pg_temp.id(2, 20 + n), pg_temp.id(0, CASE n WHEN 9 THEN 2 ELSE 1 END), 'Rent ' || n, 'rent-' || n || '@rehearsal.test' FROM generate_series(1, 9) n;

-- ── Dues ─────────────────────────────────────────────────────
INSERT INTO payment_items (id, org_id, title, category, amount) VALUES
  (pg_temp.id(3, 1), pg_temp.id(0, 1), 'Fall dues', 'dues', 400), (pg_temp.id(3, 2), pg_temp.id(0, 2), 'Fall dues', 'dues', 350),
  (pg_temp.id(3, 3), pg_temp.id(0, 1), 'Housing rent', 'housing', 0), (pg_temp.id(3, 4), pg_temp.id(0, 2), 'Housing rent', 'housing', 0);
INSERT INTO payments (id, org_id, member_id, payment_item_id, amount, paid_amount, status, due_date, late_fee)
SELECT pg_temp.id(7, 100 + n), pg_temp.id(0, org), pg_temp.id(2, n), pg_temp.id(3, org), CASE org WHEN 1 THEN 400 ELSE 350 END,
  CASE n % 3 WHEN 0 THEN 0 WHEN 1 THEN 150.50 ELSE CASE org WHEN 1 THEN 400 ELSE 350 END END, (CASE n % 3 WHEN 0 THEN 'pending' WHEN 1 THEN 'partial' ELSE 'paid' END)::payment_status, '2025-10-01', CASE n WHEN 3 THEN 25 ELSE 0 END
FROM person;

-- ── Rent ─────────────────────────────────────────────────────
INSERT INTO housing_rooms (id, org_id, room_number, capacity, monthly_rent) VALUES
  (pg_temp.id(4, 1), pg_temp.id(0, 1), '1', 20, 500), (pg_temp.id(4, 2), pg_temp.id(0, 1), '2', 20, 600), (pg_temp.id(4, 3), pg_temp.id(0, 2), '1', 20, 450);
INSERT INTO housing_assignments (id, room_id, member_id, move_in, move_out, rent_amount, rent_period)
SELECT pg_temp.id(5, n), pg_temp.id(4, CASE n WHEN 9 THEN 3 ELSE 1 END), pg_temp.id(2, 20 + n), CASE n WHEN 5 THEN '2026-06-10'::date END, CASE n WHEN 6 THEN '2026-03-15'::date END,
  CASE n WHEN 9 THEN 2200 END, CASE WHEN n IN (4, 7, 8) THEN 'monthly' ELSE 'semester' END FROM generate_series(1, 9) n;
INSERT INTO housing_assignments (id, room_id, member_id, rent_period) SELECT pg_temp.id(6, n), pg_temp.id(4, 2), pg_temp.id(2, 20 + n), 'monthly' FROM unnest(ARRAY[2, 4]) n;
CREATE TEMP TABLE charge (n int, person int, stay uuid, period text, amount numeric, due date, label text, made timestamptz);
INSERT INTO charge VALUES
  (1, 1, pg_temp.id(5, 1), 'term:2026-01-01', 2500, '2026-01-01', 'Room 1 · Spring 2026', '2026-01-04 12:00+00'),
  (2, 2, pg_temp.id(5, 2), 'term:2025-12-01', 3000, '2025-12-01', 'Room 1 · Winter and spring', '2025-12-01 12:00+00'),
  (21, 2, pg_temp.id(6, 2), '2026-01', 600, '2026-01-01', 'Room 2 · January 2026', '2025-12-20 12:00+00'),
  (3, 3, pg_temp.id(5, 3), 'term:2026-01-05', 2500, '2026-01-05', 'Room 1 · Spring', '2026-01-06 12:00+00'),
  (41, 4, pg_temp.id(5, 4), '2026-02', 500, '2026-02-01', 'Room 1 · February 2026', '2026-01-20 12:00+00'),
  (42, 4, pg_temp.id(6, 4), '2026-02', 600, '2026-02-01', 'Room 2 · February 2026', '2026-01-21 12:00+00'),
  (5, 5, pg_temp.id(5, 5), 'term:2026-01-01', 1500, '2026-06-10', 'Room 1 · January to August', '2026-01-10 12:00+00'),
  (6, 6, pg_temp.id(5, 6), 'term:2026-01-01', 1500, '2026-01-01', 'Room 1 · Spring 2026', '2026-01-04 12:00+00'),
  (71, 7, pg_temp.id(5, 7), '2026-01', 500, '2026-01-01', 'Room 1 · January 2026', '2026-01-01 12:00+00'),
  (72, 7, pg_temp.id(5, 7), '2026-02', 500, '2026-02-01', 'Room 1 · February 2026', '2026-02-01 12:00+00'),
  (81, 8, pg_temp.id(5, 8), '2026-04', 500, '2026-04-01', 'Room 1 · April 2026', '2026-04-01 12:00+00'),
  (9, 9, pg_temp.id(5, 9), 'term:2025-08-01', 2200, '2025-08-01', 'Room 1 · Fall 2025', '2025-08-02 12:00+00');
INSERT INTO payments (id, org_id, member_id, payment_item_id, amount, paid_amount, status, due_date, notes, housing_assignment_id, rent_period, created_at)
SELECT pg_temp.id(7, n), pg_temp.id(0, CASE person WHEN 9 THEN 2 ELSE 1 END), pg_temp.id(2, 20 + person), pg_temp.id(3, CASE person WHEN 9 THEN 4 ELSE 3 END), amount,
  CASE WHEN n IN (1, 9) THEN amount ELSE 0 END, (CASE WHEN n IN (1, 9) THEN 'paid' ELSE 'pending' END)::payment_status, due, 'Rent: ' || label, stay, period, made FROM charge;
DELETE FROM housing_assignments WHERE id = pg_temp.id(5, 8);
INSERT INTO audit_logs (org_id, action, resource_type, metadata, created_at)
SELECT pg_temp.id(0, org), 'housing_rent_charges_created', 'payments', jsonb_build_object('created', made, 'term', jsonb_build_object('start', starts, 'end', ends, 'label', label)), at::timestamptz
FROM (VALUES (1, 2, '2026-01-01', '2026-05-31', 'Spring 2026', '2026-01-04 12:00:03+00'), (1, 1, '2025-12-01', '2026-05-31', 'Winter and spring', '2025-12-01 12:00:03+00'),
  (1, 1, '2026-01-01', '2026-08-15', 'January to August', '2026-01-10 12:00:03+00'), (2, 1, '2025-08-01', '2025-12-31', 'Fall 2025', '2025-08-02 12:00:03+00')) AS run(org, made, starts, ends, label, at);

-- ── Recruitment, points and standards ────────────────────────
INSERT INTO pnm_leads (id, org_id, full_name) VALUES (pg_temp.id(8, 1), pg_temp.id(0, 1), 'Recruit A'), (pg_temp.id(8, 2), pg_temp.id(0, 1), 'Recruit B'), (pg_temp.id(8, 3), pg_temp.id(0, 2), 'Recruit C');
INSERT INTO pnm_evaluations (id, pnm_id, evaluator_id, character, comments) VALUES
  (pg_temp.id(8, 11), pg_temp.id(8, 1), pg_temp.id(1, 3), 4, 'Kind'), (pg_temp.id(8, 12), pg_temp.id(8, 1), pg_temp.id(1, 6), 3, 'Quiet'), (pg_temp.id(8, 13), pg_temp.id(8, 2), NULL, 5, 'No name'), (pg_temp.id(8, 14), pg_temp.id(8, 3), pg_temp.id(1, 12), 2, 'Late');
INSERT INTO events (id, org_id, title, type, starts_at, created_by) VALUES
  (pg_temp.id(8, 21), pg_temp.id(0, 1), 'Chapter meeting', 'chapter_meeting', '2025-10-05 23:00+00', pg_temp.id(1, 1)), (pg_temp.id(8, 22), pg_temp.id(0, 2), 'Service day', 'service', '2025-10-11 15:00+00', pg_temp.id(1, 9));
INSERT INTO event_rsvps (event_id, member_id, user_id, status, checked_in) SELECT pg_temp.id(8, 20 + org), pg_temp.id(2, n), pg_temp.id(1, n), 'going', n % 2 = 1 FROM person WHERE status = 'active';
-- The same event awarded twice, a deduction, and one request of each kind.
INSERT INTO member_point_entries (id, org_id, member_id, event_id, points, reason, entry_type) VALUES
  (pg_temp.id(8, 31), pg_temp.id(0, 1), pg_temp.id(2, 5), pg_temp.id(8, 21), 10, 'Attended', 'earned'), (pg_temp.id(8, 32), pg_temp.id(0, 1), pg_temp.id(2, 5), pg_temp.id(8, 21), 10, 'Attended', 'earned'),
  (pg_temp.id(8, 33), pg_temp.id(0, 1), pg_temp.id(2, 4), NULL, 5, 'Late to meeting', 'deduction'), (pg_temp.id(8, 34), pg_temp.id(0, 2), pg_temp.id(2, 11), pg_temp.id(8, 22), 20, 'Service', 'earned');
INSERT INTO point_requests (id, org_id, member_id, points_requested, reason, status, point_entry_id) VALUES
  (pg_temp.id(8, 41), pg_temp.id(0, 1), pg_temp.id(2, 5), 10, 'Set up chairs', 'pending', NULL), (pg_temp.id(8, 42), pg_temp.id(0, 2), pg_temp.id(2, 11), 20, 'Service', 'approved', pg_temp.id(8, 34)), (pg_temp.id(8, 43), pg_temp.id(0, 2), pg_temp.id(2, 10), 5, 'Forgot', 'denied', NULL);
INSERT INTO standards_cases (id, org_id, respondent_id, respondent_name, case_type, description) VALUES
  (pg_temp.id(8, 51), pg_temp.id(0, 1), pg_temp.id(2, 5), 'Person 5', 'attendance', 'Missed three meetings'), (pg_temp.id(8, 52), pg_temp.id(0, 2), NULL, 'Someone', 'other', 'No roster entry');

-- ── Documents, photos and the rest ───────────────────────────
INSERT INTO documents (id, org_id, uploaded_by, title, storage_path, url, version, is_private) VALUES
  (pg_temp.id(8, 61), pg_temp.id(0, 1), pg_temp.id(1, 1), 'Bylaws', pg_temp.id(0, 1) || '/bylaws-2.pdf', '', 2, false), (pg_temp.id(8, 62), pg_temp.id(0, 2), pg_temp.id(1, 9), 'Budget', pg_temp.id(0, 2) || '/budget.pdf', '', 1, true);
INSERT INTO document_versions (id, document_id, version, storage_path, url, uploaded_by) VALUES (pg_temp.id(8, 63), pg_temp.id(8, 61), 1, pg_temp.id(0, 1) || '/bylaws-1.pdf', '', pg_temp.id(1, 1));
INSERT INTO photo_albums (id, org_id, event_id, title) VALUES (pg_temp.id(8, 71), pg_temp.id(0, 1), pg_temp.id(8, 21), 'Meeting');
INSERT INTO photos (id, org_id, album_id, uploaded_by, storage_path, url, status, likes)
SELECT pg_temp.id(8, 80 + g), pg_temp.id(0, 1 + g % 2), CASE g % 2 WHEN 0 THEN pg_temp.id(8, 71) END, pg_temp.id(1, 1 + 8 * (g % 2)), pg_temp.id(0, 1 + g % 2) || '/photo-' || g || '.jpg', '', (CASE g % 3 WHEN 0 THEN 'pending' ELSE 'approved' END)::photo_status, g FROM generate_series(1, 9) g;
INSERT INTO storage.objects (bucket_id, name, owner_id) SELECT 'photos', storage_path, uploaded_by::text FROM photos WHERE org_id IN (pg_temp.id(0, 1), pg_temp.id(0, 2));
INSERT INTO storage.objects (bucket_id, name, owner_id) SELECT 'documents', storage_path, uploaded_by::text FROM documents WHERE org_id IN (pg_temp.id(0, 1), pg_temp.id(0, 2));
INSERT INTO maintenance_requests (id, org_id, submitted_by, description, status) VALUES (pg_temp.id(8, 91), pg_temp.id(0, 1), pg_temp.id(1, 5), 'Leaky tap', 'open');
INSERT INTO reimbursements (id, org_id, submitted_by, submitted_by_name, amount, category, description, status, rejection_reason) VALUES
  (pg_temp.id(8, 95), pg_temp.id(0, 1), pg_temp.id(1, 5), 'Person 5', 24.50, 'Other', 'Tape', 'submitted', NULL), (pg_temp.id(8, 96), pg_temp.id(0, 2), pg_temp.id(1, 11), 'Person 11', 60, 'Other', 'Paint', 'needs_info', 'Which store?');
INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth) VALUES (pg_temp.id(8, 97), pg_temp.id(1, 1), 'https://push.test/shared', 'x', 'x'), (pg_temp.id(8, 98), pg_temp.id(1, 5), 'https://push.test/shared', 'x', 'x');
INSERT INTO nme_modules (id, org_id, title) VALUES (pg_temp.id(8, 99), pg_temp.id(0, 2), 'History');
INSERT INTO alumni_profiles (id, org_id, full_name) VALUES (pg_temp.id(8, 100), pg_temp.id(0, 1), 'Alum A');
INSERT INTO sports_equipment (id, org_id, item_name) VALUES (pg_temp.id(8, 101), pg_temp.id(0, 2), 'Net');
COMMIT;
