-- db/122: a branch's own ending for employee codes.
--
-- New employees get the next number of the account's one numbering, plus their
-- branch's ending when it has one: EMP012-J (Andreas, 2026-12-23). Existing codes
-- never change: employees sign in with their links, and the codes are on recorded
-- time. Set in Admin > Branches. 1-5 capital letters or digits, NULL = no ending.
--
-- A merge that gave clashing codes an ending keeps that ending as the merged branch's
-- own (db/117, amended with this). For merges already done, the ending is filled in
-- here from the codes themselves: a merged branch whose suffixed codes all share one
-- ending gets it. Nothing else is touched.
--
-- Run before the code and before the amended db/117 (which writes this column).
--
-- Step 1, read only: which merged branches would get an ending.
--   SELECT b.name, t.name AS account, x.sfx, x.codes
--     FROM (SELECT branch_id, min(substring(employee_code from '^EMP[0-9]+-([A-Z0-9]{1,5})$')) AS sfx,
--                  count(DISTINCT substring(employee_code from '^EMP[0-9]+-([A-Z0-9]{1,5})$')) AS n, count(*) AS codes
--             FROM employees WHERE employee_code ~ '^EMP[0-9]+-[A-Z0-9]{1,5}$' GROUP BY branch_id) x
--     JOIN branches b ON b.id = x.branch_id JOIN tenants t ON t.id = b.tenant_id
--    WHERE x.n = 1
--      AND b.id IN (SELECT (jsonb_array_elements(report -> 'branches') ->> 'id')::uuid FROM account_merges);
--
-- Check afterwards:
--   SELECT data_type FROM information_schema.columns
--    WHERE table_name = 'branches' AND column_name = 'employee_code_suffix';   -- text
--   SELECT count(*) FROM pg_constraint WHERE conname = 'branches_employee_code_suffix_chk';  -- 1
--   SELECT b.name, b.employee_code_suffix FROM branches b WHERE b.employee_code_suffix IS NOT NULL;
--   -- the rows step 1 listed

ALTER TABLE branches ADD COLUMN IF NOT EXISTS employee_code_suffix text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_employee_code_suffix_chk') THEN
    ALTER TABLE branches ADD CONSTRAINT branches_employee_code_suffix_chk
      CHECK (employee_code_suffix IS NULL OR employee_code_suffix ~ '^[A-Z0-9]{1,5}$');
  END IF;
END $$;

UPDATE branches b SET employee_code_suffix = x.sfx
  FROM (SELECT branch_id, min(substring(employee_code from '^EMP[0-9]+-([A-Z0-9]{1,5})$')) AS sfx,
               count(DISTINCT substring(employee_code from '^EMP[0-9]+-([A-Z0-9]{1,5})$')) AS n
          FROM employees WHERE employee_code ~ '^EMP[0-9]+-[A-Z0-9]{1,5}$' GROUP BY branch_id) x
 WHERE b.id = x.branch_id AND x.n = 1 AND b.employee_code_suffix IS NULL
   AND b.id IN (SELECT (jsonb_array_elements(report -> 'branches') ->> 'id')::uuid FROM account_merges);
