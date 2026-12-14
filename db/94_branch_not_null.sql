-- 94_branch_not_null.sql
-- Branch model, step 2b: branch_id becomes required. See .claude/docs/branch-model.md.
--
-- Run ONLY after db/93 and its check show 0 rows without a branch. If any table still
-- has one, this refuses that table (Postgres scans it when setting NOT NULL) and the
-- whole file rolls back: nothing changes.
--
-- From here a row can never become invisible to every branch view. New rows still
-- get their branch from the db/93 rules, so the app needs no change.
--
-- One exception: contact_messages keeps a nullable branch_id, because its tenant_id
-- is nullable too: a message with no account has no branch.
-- Safe to re-run.

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.table_schema, c.table_name
      FROM information_schema.columns c
     WHERE c.column_name = 'branch_id'
       AND c.is_nullable = 'YES'
       AND NOT (c.table_schema = 'public' AND c.table_name = 'contact_messages')
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ALTER COLUMN branch_id SET NOT NULL',
                   r.table_schema, r.table_name);
  END LOOP;
END $$;

-- Check: every branch table should show NO here, except contact_messages (YES).
--   SELECT table_schema, table_name, is_nullable FROM information_schema.columns
--    WHERE column_name = 'branch_id' ORDER BY is_nullable DESC, 1, 2;
