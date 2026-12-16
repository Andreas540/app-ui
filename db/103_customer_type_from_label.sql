-- db/103_customer_type_from_label.sql
-- Repairs customers whose customer_type holds the account's display label for
-- direct customers (e.g. 'Demo') instead of the type itself.
--
-- The type is 'Direct' (or the legacy 'BLV') or 'Partner'; the direct label is set
-- in Admin and is only what direct customers are called on screen. New, Edit and
-- Merge Customer saved the label as the type (fixed in the same commit), so an
-- account with its own label got customers that, e.g., the Payments customer list
-- leaves out: it lists only Direct, BLV and Partner.
--
-- Every other value is a direct customer saved with a label: the app only ever
-- offers direct or Partner, and the import maps anything but 'partner' to direct.
-- Accounts that use the legacy 'BLV' get 'BLV'; everyone else 'Direct'.
-- NULL types are left alone (not written by these forms).
--
-- Safe to re-run. One transaction.

-- Check BEFORE running (read-only): what will change, per account and value.
--   SELECT t.name AS account, c.customer_type, count(*) AS customers
--     FROM customers c JOIN tenants t ON t.id = c.tenant_id
--    WHERE c.customer_type NOT IN ('Direct', 'BLV', 'Partner')
--    GROUP BY 1, 2 ORDER BY 1, 2;

BEGIN;

UPDATE customers c
   SET customer_type = CASE
         WHEN EXISTS (SELECT 1 FROM customers x
                       WHERE x.tenant_id = c.tenant_id AND x.customer_type = 'BLV')
         THEN 'BLV' ELSE 'Direct' END
 WHERE c.customer_type NOT IN ('Direct', 'BLV', 'Partner');

COMMIT;

-- Check after running:
--   SELECT count(*) AS label_types FROM customers
--    WHERE customer_type NOT IN ('Direct', 'BLV', 'Partner');
--   -- expect: 0
