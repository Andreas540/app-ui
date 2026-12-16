-- db/106_restore_tenants_booking_slug.sql
-- Puts tenants.booking_slug back as an empty column, because Andreas's Power BI
-- model "BLV reports" reads the tenants table and its refresh fails without it
-- ("The 'booking_slug' column does not exist in the rowset", 2026-12-16).
-- db/104 dropped it as unused; the booking link lives on branches.booking_slug
-- (db/101) and the app does not read this column.
--
-- Kept only for Power BI: always empty, not used by the app. Do not drop it
-- again without updating the Power BI model first.
--
-- Safe to re-run.

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS booking_slug text;

-- Check after running:
--   SELECT count(*) AS column_back FROM information_schema.columns
--    WHERE table_name = 'tenants' AND column_name = 'booking_slug';
--   -- expect: 1
