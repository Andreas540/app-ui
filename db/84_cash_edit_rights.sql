-- 84_cash_edit_rights.sql
-- Money In / Out: Tenant Admin → Cash chooses which users may edit and delete their
-- own cash transactions. Unticked users can still register entries but not change
-- them. Admins always may. Checked server-side in cash-transactions.mjs.
--
-- Additive and safe to re-run. DEFAULT TRUE keeps today's behaviour (everyone may
-- edit their own) until an admin unticks someone. Run BEFORE the code goes live:
-- the new code reads this column.

ALTER TABLE tenant_memberships ADD COLUMN IF NOT EXISTS can_edit_cash BOOLEAN NOT NULL DEFAULT TRUE;
