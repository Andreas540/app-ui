-- 87_employee_external_pages.sql
-- Which external employee pages each employee may use (time reporting, pending
-- orders). The tenant setting in tenants.ui_config.ui.employeePages (Tenant Admin
-- → Employees → Other) is the master switch; this column holds only per-employee
-- values that differ from the start values (time reporting ticked, pending orders
-- unticked), e.g. {"pendingOrders": true}. See
-- netlify/functions/utils/employee-pages.mjs.
--
-- Every existing employee gets '{}' = time reporting on, pending orders off.
-- Nobody loses time reporting.
--
-- Additive and safe to re-run. Run BEFORE the code goes live: the new code reads
-- and writes this column.

ALTER TABLE employees ADD COLUMN IF NOT EXISTS external_pages JSONB NOT NULL DEFAULT '{}'::jsonb;
