-- db/123: Search comes with every account (Andreas, 2026-12-27).
--
-- Search is its own module now (src/lib/modules.ts 'general'), included with every
-- account like Admin, instead of being part of Sales. This adds 'search' to the
-- page list of every account that lacks it. Which users have it is unchanged:
-- a user with their own page list keeps exactly that list (tick Search for them in
-- Tenant Admin > Users > Permissions); a user without one gets the account's list,
-- so Search too. Merged-away accounts (merged_into set) are left as they are:
-- nobody can log into them. Nothing else changes. Power BI does not read
-- tenants.features.
--
-- Step 1, read only: the accounts that get it.
--   SELECT name FROM tenants
--    WHERE merged_into IS NULL AND features IS NOT NULL AND jsonb_typeof(features) = 'array' AND NOT features ? 'search'
--    ORDER BY name;
--
-- Check afterwards (expected 0):
--   SELECT count(*) FROM tenants
--    WHERE merged_into IS NULL AND features IS NOT NULL AND jsonb_typeof(features) = 'array' AND NOT features ? 'search';

UPDATE tenants SET features = features || '["search"]'::jsonb
 WHERE merged_into IS NULL AND features IS NOT NULL AND jsonb_typeof(features) = 'array' AND NOT features ? 'search';
