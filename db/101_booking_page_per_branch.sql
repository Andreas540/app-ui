-- db/101_booking_page_per_branch.sql
-- Branch model step 3: each branch can have its own booking page (own link and
-- service hours). Decided 2026-12-15: hours per branch (services stay shared);
-- payments stay one set of credentials for the business.
--
-- 1. branches.booking_slug: the branch's booking link, unique across all branches.
--    Each account's current link is copied onto its only branch, so every link
--    keeps working. tenants.booking_slug stays for now (the code live today reads
--    it) and is dropped in the pass before a second branch.
-- 2. service_availability gets a per-branch key next to the per-account one.
--    Every row already has its branch (db/92-94). With one branch per account both
--    keys hold, so the code live today keeps working after this runs.
--
-- Safe to re-run. One transaction: if anything fails, nothing changes.

BEGIN;

ALTER TABLE branches ADD COLUMN IF NOT EXISTS booking_slug text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_booking_slug_key') THEN
    ALTER TABLE branches ADD CONSTRAINT branches_booking_slug_key UNIQUE (booking_slug);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_availability_branch_key') THEN
    ALTER TABLE service_availability
      ADD CONSTRAINT service_availability_branch_key UNIQUE (branch_id, service_id, day_of_week);
  END IF;
END $$;

-- Copy each account's link onto its only branch (accounts with several branches
-- have none yet; their links are set per branch in Tenant Admin).
UPDATE branches b
   SET booking_slug = t.booking_slug
  FROM tenants t
 WHERE t.id = b.tenant_id
   AND t.booking_slug IS NOT NULL
   AND b.booking_slug IS NULL
   AND (SELECT count(*) FROM branches x WHERE x.tenant_id = b.tenant_id) = 1;

COMMIT;

-- Check after running: every account link is on its branch, and the new keys exist.
--   SELECT
--     (SELECT count(*) FROM tenants WHERE booking_slug IS NOT NULL) AS account_links,
--     (SELECT count(*) FROM branches WHERE booking_slug IS NOT NULL) AS branch_links,
--     (SELECT count(*) FROM tenants t WHERE t.booking_slug IS NOT NULL
--         AND NOT EXISTS (SELECT 1 FROM branches b WHERE b.tenant_id = t.id
--                          AND b.booking_slug = t.booking_slug)) AS links_not_copied,
--     (SELECT count(*) FROM pg_constraint WHERE conname IN
--         ('branches_booking_slug_key', 'service_availability_branch_key')) AS new_keys;
--   -- expect: account_links = branch_links, links_not_copied 0, new_keys 2
