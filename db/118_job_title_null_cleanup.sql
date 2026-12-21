-- db/118: remove the job title "null".
--
-- Saving an employee with no job title stored the text "null", both as the
-- employee's title and as a title in the dropdown (employees.mjs, fixed in the
-- same commit). This turns it back into "no title". The employees UPDATE touches
-- only job_title (and updated_at, via trg_employees_updated_at); no salary, time
-- entry or history row is involved.
--
-- Step 1, read-only: confirm the only trigger on employees is the updated_at one.
--   SELECT tgname, tgfoid::regproc FROM pg_trigger
--    WHERE tgrelid = 'employees'::regclass AND NOT tgisinternal;
--   Expected: one row, trg_employees_updated_at / set_updated_at.
--
-- Step 2: run this file.
--
-- Check afterwards (expected 0, 0):
--   SELECT (SELECT count(*) FROM employees WHERE job_title = 'null'),
--          (SELECT count(*) FROM employee_job_titles WHERE name = 'null');

BEGIN;

UPDATE employees SET job_title = NULL WHERE job_title = 'null';
DELETE FROM employee_job_titles WHERE name = 'null';

COMMIT;
