-- 86_employee_language.sql
-- Each employee's language on the external employee page (time reporting).
-- Chosen on New Employee / Edit Employee; the tenant's default for new employees
-- is Tenant Admin → Employees → Other (ui_config.ui.employeeLanguage: 'tenant' |
-- 'es' | 'en', no column needed).
--
-- DEFAULT 'es' keeps today's behaviour: the page has always opened in Spanish, so
-- every existing employee gets 'es'. Values are checked in employees.mjs (en/es
-- for now), not by a constraint, so adding a language later needs no migration.
--
-- Additive and safe to re-run. Run BEFORE the code goes live: the new code reads
-- and writes this column.

ALTER TABLE employees ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'es';
