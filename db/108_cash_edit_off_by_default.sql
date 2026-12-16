-- db/108_cash_edit_off_by_default.sql
-- Tenant Admin → Cash "Edit & delete" starts unticked for new users (Andreas,
-- 2026-12-16). db/84 made it on by default, and with it a user also sees the change
-- history under Money In/Out (history is shown to admins and to anyone who may
-- edit). Existing users keep exactly what they have; only the default changes.
--
-- No code change: the app reads the stored value. Safe to re-run.

-- Check BEFORE (read-only): the column as it is now.
--   SELECT column_default, is_nullable FROM information_schema.columns
--    WHERE table_name = 'tenant_memberships' AND column_name = 'can_edit_cash';
--   -- expect today: true, NO

ALTER TABLE tenant_memberships ALTER COLUMN can_edit_cash SET DEFAULT false;

-- Check after running:
--   SELECT column_default FROM information_schema.columns
--    WHERE table_name = 'tenant_memberships' AND column_name = 'can_edit_cash';
--   -- expect: false
