-- What the newer migrations did to the rows that were already there, and which rows they added.
-- A new column is not a change; a removed column is.
CREATE TEMP TABLE now_rows AS SELECT * FROM rehearsal.copy_rows();
SELECT 'changed' AS kind, tbl, columns, count(*) FROM (
  SELECT b.tbl, b.key, string_agg(c.name, ', ' ORDER BY c.name) AS columns
  FROM rehearsal.rows b JOIN now_rows a ON a.tbl = b.tbl AND a.key = b.key
  CROSS JOIN LATERAL jsonb_object_keys(b.content) AS c(name)
  WHERE b.content -> c.name IS DISTINCT FROM a.content -> c.name
  GROUP BY b.tbl, b.key
) x GROUP BY tbl, columns
UNION ALL
SELECT 'removed', b.tbl, '', count(*) FROM rehearsal.rows b WHERE NOT EXISTS (SELECT 1 FROM now_rows a WHERE a.tbl = b.tbl AND a.key = b.key) GROUP BY b.tbl
UNION ALL
SELECT 'added', a.tbl, '', count(*) FROM now_rows a WHERE NOT EXISTS (SELECT 1 FROM rehearsal.rows b WHERE b.tbl = a.tbl AND b.key = a.key) GROUP BY a.tbl
ORDER BY 1, 2, 3;
