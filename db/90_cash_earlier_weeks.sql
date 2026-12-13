-- 90_cash_earlier_weeks.sql
-- Money In / Out: Tenant Admin → Cash chooses which users may look back at earlier
-- weeks (up to 12 weeks back, as on Cash Overview) of their own entries. Unticked users see
-- this week and last week, as before. Admins always may. Checked server-side in
-- cash-transactions.mjs.
--
-- Additive and safe to re-run. DEFAULT FALSE keeps today's behaviour until an admin
-- ticks someone. Run BEFORE the code goes live: the new code reads this column.

ALTER TABLE tenant_memberships ADD COLUMN IF NOT EXISTS can_view_earlier_cash BOOLEAN NOT NULL DEFAULT FALSE;
