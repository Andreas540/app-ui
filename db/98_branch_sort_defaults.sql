-- db/98_branch_sort_defaults.sql
-- Branch model step 3: default sort orders per branch.
--
-- The account keeps its values on tenants, as today. A branch may override each
-- group with the same column names; NULL means "same as the whole business", and a
-- group is either fully set or fully NULL.
--   Customers:     default_customer_sort + customer_sort_use_custom
--   Partners:      default_partner_sort  + partner_sort_use_custom
--   Time Approval: time_approval_sort    + time_approval_sort_desc
--
-- A branch's values apply when exactly that branch is in view (the branch
-- selector, or a user limited to that one branch). Several branches in view use
-- the account's values.
--
-- Additive and safe to re-run. The old code never reads these columns.

BEGIN;

ALTER TABLE branches ADD COLUMN IF NOT EXISTS default_customer_sort    text;
ALTER TABLE branches ADD COLUMN IF NOT EXISTS customer_sort_use_custom boolean;
ALTER TABLE branches ADD COLUMN IF NOT EXISTS default_partner_sort     text;
ALTER TABLE branches ADD COLUMN IF NOT EXISTS partner_sort_use_custom  boolean;
ALTER TABLE branches ADD COLUMN IF NOT EXISTS time_approval_sort       text;
ALTER TABLE branches ADD COLUMN IF NOT EXISTS time_approval_sort_desc  boolean;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_customer_sort_chk') THEN
    ALTER TABLE branches ADD CONSTRAINT branches_customer_sort_chk CHECK (
      (default_customer_sort IS NULL AND customer_sort_use_custom IS NULL)
      OR (default_customer_sort IS NOT NULL AND default_customer_sort IN ('name', 'owed') AND customer_sort_use_custom IS NOT NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_partner_sort_chk') THEN
    ALTER TABLE branches ADD CONSTRAINT branches_partner_sort_chk CHECK (
      (default_partner_sort IS NULL AND partner_sort_use_custom IS NULL)
      OR (default_partner_sort IS NOT NULL AND default_partner_sort IN ('name', 'owed') AND partner_sort_use_custom IS NOT NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_time_approval_sort_chk') THEN
    ALTER TABLE branches ADD CONSTRAINT branches_time_approval_sort_chk CHECK (
      (time_approval_sort IS NULL AND time_approval_sort_desc IS NULL)
      OR (time_approval_sort IS NOT NULL AND time_approval_sort IN ('name', 'code', 'salary', 'role', 'recent') AND time_approval_sort_desc IS NOT NULL));
  END IF;
END $$;

COMMIT;

-- Check after running: six columns, three constraints, no branch overrides yet.
--   SELECT
--     (SELECT count(*) FROM information_schema.columns
--       WHERE table_name = 'branches' AND column_name IN
--         ('default_customer_sort', 'customer_sort_use_custom', 'default_partner_sort',
--          'partner_sort_use_custom', 'time_approval_sort', 'time_approval_sort_desc')) AS columns,
--     (SELECT count(*) FROM pg_constraint WHERE conname IN
--         ('branches_customer_sort_chk', 'branches_partner_sort_chk',
--          'branches_time_approval_sort_chk')) AS constraints,
--     (SELECT count(*) FROM branches WHERE default_customer_sort IS NOT NULL
--         OR default_partner_sort IS NOT NULL OR time_approval_sort IS NOT NULL) AS overrides;
--   -- expect: columns 6, constraints 3, overrides 0
