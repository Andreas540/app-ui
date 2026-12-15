-- db/100_clear_single_branch_values.sql
-- With one branch there is one set of values, the account's (Andreas, 2026-12-15).
-- From now on the server saves a branch value as the account's while an account
-- has one branch, and Tenant Admin shows no branch picker until there are two.
--
-- This clears branch values already stored on one-branch accounts, so what Tenant
-- Admin shows is what applies. Today that is only what the branch admin test left
-- on Demo Company (break options, customer sort). Accounts with two or more
-- branches are not touched.
--
-- Safe to re-run. One transaction.

BEGIN;

UPDATE branches b
   SET break_flexible_enabled   = NULL, break_fixed_minutes     = NULL,
       default_customer_sort    = NULL, customer_sort_use_custom = NULL,
       default_partner_sort     = NULL, partner_sort_use_custom  = NULL,
       time_approval_sort       = NULL, time_approval_sort_desc  = NULL,
       theme_skin               = NULL, theme_mode               = NULL,
       default_timezone         = NULL
 WHERE (SELECT count(*) FROM branches x WHERE x.tenant_id = b.tenant_id) = 1
   AND (break_flexible_enabled IS NOT NULL OR break_fixed_minutes IS NOT NULL
        OR default_customer_sort IS NOT NULL OR default_partner_sort IS NOT NULL
        OR time_approval_sort IS NOT NULL OR theme_skin IS NOT NULL
        OR default_timezone IS NOT NULL);

COMMIT;

-- Check after running: no one-branch account has branch values left.
--   SELECT count(*) AS single_branch_values
--     FROM branches b
--    WHERE (SELECT count(*) FROM branches x WHERE x.tenant_id = b.tenant_id) = 1
--      AND (break_flexible_enabled IS NOT NULL OR break_fixed_minutes IS NOT NULL
--           OR default_customer_sort IS NOT NULL OR default_partner_sort IS NOT NULL
--           OR time_approval_sort IS NOT NULL OR theme_skin IS NOT NULL
--           OR default_timezone IS NOT NULL);
--   -- expect: 0
