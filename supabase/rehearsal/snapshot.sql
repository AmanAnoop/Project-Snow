-- Keeps a copy of every row in public, auth.users and storage.objects before the newer migrations.
CREATE SCHEMA rehearsal;
CREATE TABLE rehearsal.rows (tbl text, key text, content jsonb);
CREATE FUNCTION rehearsal.copy_rows() RETURNS TABLE (tbl text, key text, content jsonb) LANGUAGE plpgsql AS $$
DECLARE t record;
BEGIN
  FOR t IN SELECT schemaname, tablename FROM pg_tables
    WHERE schemaname = 'public' OR (schemaname, tablename) IN (('auth', 'users'), ('storage', 'objects')) ORDER BY 1, 2
  LOOP
    -- A row without an id is its own key.
    RETURN QUERY EXECUTE format('SELECT %L::text, coalesce(to_jsonb(r) ->> ''id'', to_jsonb(r)::text), to_jsonb(r) FROM %I.%I r', t.schemaname || '.' || t.tablename, t.schemaname, t.tablename);
  END LOOP;
END;
$$;
INSERT INTO rehearsal.rows SELECT * FROM rehearsal.copy_rows();
