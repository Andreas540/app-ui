# Deploy Workflow — Bizniz Optimizer

Rules for Claude Code. Follow these on every task that changes code or the database.

## Environments
| | Git branch | Netlify | Neon DB |
|---|---|---|---|
| **Staging** | `staging` | `staging--<site>.netlify.app` | `staging` branch |
| **Production** | `main` | app.biznizoptimizer.com | `production` branch (Neon's default) |

The Neon branch holding live data is named `production`, not `main`. The git
branch is `main`. Don't let the two names mislead you when copying a connection
string.

A Neon branch is a snapshot of its parent at the moment it is created, so a stale
branch holds a stale schema. The project also has a `development` branch from a
year ago and two Feb 2026 backups — all far behind the migrations and unusable as
staging. Create `staging` fresh from `production`, or reset an old branch from its
parent before using it.

Local `.env` (gitignored, never committed) — see `.env.example`:
```
STAGING_DATABASE_URL=...
PROD_DATABASE_URL=...
```

## Hard rules
- **Never** commit or push directly to `main`.
- **Never** run SQL against `PROD_DATABASE_URL` without Andreas typing explicit approval in chat for that specific migration.
- **Never** commit `.env`, secrets or connection strings.
- If unsure which branch or DB you are on, stop and check before acting.

## 1. Start of task
- [ ] `git checkout staging && git pull`
- [ ] For larger work: `git checkout -b feature/<short-name>` from `staging`
- [ ] Confirm the current branch with `git branch --show-current`

## 2. While working
- [ ] Commit small, clear steps: `git commit -m "<area>: <what changed>"`
- [ ] Run `npm run build` (and tests if present) before pushing; fix errors first

## 3. Database migrations
Andreas runs all SQL himself in the Neon console. Claude writes the file and hands
it over; Claude does not run SQL.
- [ ] New migration = next number in `db/`, e.g. `db/79_<description>.sql`
- [ ] Write it to be safe to re-run (`IF NOT EXISTS`, `IF EXISTS`) and additive, so
      the old code still works against the new schema
- [ ] Andreas applies it to the Neon **staging** branch; Claude gives a SELECT to verify
- [ ] Claude adds the file to "Pending for production" at the bottom of this doc
- [ ] Runtime schema changes inside `.mjs` files (`ALTER TABLE ... IF NOT EXISTS` in
      functions or `bootstrap.mjs`) run by themselves when the code deploys. List them
      under "Pending" too, marked *runs with the code*, so they are not a surprise.

## 4. "deploy" — push to staging
Claude commits locally while working and pushes only when Andreas says **deploy**.
- [ ] `npm run build` passes
- [ ] `git push origin staging`
- [ ] Tell Andreas: what changed, which migrations are pending, what to test on the staging URL

## 5. "go live" — promote to production
One command. It pauses only when there is SQL to run.
- [ ] Open a PR `staging` → `main` (`gh pr create --base main --head staging`) listing
      the changes and the pending migrations
- [ ] **No pending SQL:** merge the PR
- [ ] **Pending SQL:** list the files in order and stop. Andreas runs them on the Neon
      **production** branch and replies "done". Then merge.
      Order matters: database first, code second. Additive migrations don't break
      the old code during the gap; new code against the old schema would.
- [ ] Netlify builds production from `main`
- [ ] Move the migrations from "Pending" to "Applied to production" below
- [ ] Sync: `git checkout staging && git merge main && git push`

## 6. If something breaks in production
- [ ] Netlify → Deploys → pick the last good deploy → **Publish deploy** (instant rollback of the code)
- [ ] DB changes don't roll back automatically: write a reverse migration, test it on staging, then apply it to prod with approval

---

## What staging is not

**A Neon branch of production carries live credentials and live customer data.**
Tenant Stripe keys are columns in the database, not environment variables
(`tenant_payment_providers.secret_key`). A staging database branched from
production can therefore charge real cards and create real payment links, and the
same data drives SMS and email to real customers. Before using a fresh staging
branch, blank those columns on it:

```sql
-- On STAGING only. Check the branch selector or use $STAGING_DATABASE_URL.
UPDATE tenant_payment_providers
SET secret_key = NULL, publishable_key = NULL, webhook_secret = NULL;
```

To test payments on staging, put Stripe's **test** keys in instead of NULL
(`pk_test_…` / `sk_test_…`, from the Stripe dashboard with Test mode on). Card
4242 4242 4242 4242 then works end to end and no money moves. The physical card
reader cannot be used in test mode; Stripe's simulated reader covers that, and is
separate setup.

The customer phone numbers and email addresses are still real. Treat the staging
database as production data under a different name: same care, same access.

**Scheduled functions do not run on staging.** Netlify fires them only on
published production deploys, so the seven hourly jobs in `netlify.toml` (product
costs, shipping costs, salaries, booking reminders, Stripe usage sync) are dormant
on a branch deploy. To exercise one, use **Run now** on the Netlify Functions page.
The upside is that staging cannot silently rewrite data in the background; the
downside is that those jobs reach production untested.

**Refreshing staging's data.** A branch never follows its parent forward. To pull
in current production data, use **Reset from parent** on the Neon `staging` branch.
Two things come with every reset:

1. The Stripe keys come back. Re-run the blanking UPDATE above.
2. Migrations applied to staging but not yet to production are discarded. Re-apply
   them from `db/` in order.

Reset only when a test needs current data. A month-old copy of the customers and
orders exercises a new feature just as well.

**Local `npm run dev` talks to staging.** Every API call goes through `API_BASE`
(`src/lib/apiBase.ts`). In deployed builds it is `''`, so each site calls its own
functions and database. In local dev it is `VITE_API_BASE` from `.env`, defaulting
to `https://staging--data-entry-beta.netlify.app`, so local work reads and writes the
staging database. To work against production on purpose, set
`VITE_API_BASE=https://data-entry-beta.netlify.app` in `.env`, restart `npm run dev`,
and remove it again afterwards. You may need to log in again after switching.

## Netlify environment variables

Scope these to the `staging` branch in Netlify, not to all contexts. Anything left
unset simply disables that feature on staging, which is usually what you want —
the code checks for the credentials and skips the call.

**Must be set**

| Variable | Note for staging |
|---|---|
| `DATABASE_URL` | the Neon **staging** branch, pooled connection |
| `JWT_SECRET` | generate a separate one — a production token must not unlock staging |
| `EMPLOYEE_TOKEN_SECRET` | separate; signs the employee time-entry links |
| `CUSTOMER_TOKEN_SECRET` | separate |
| `ORDER_PAGE_SECRET` | separate |
| `SITE_URL` | the staging URL, so generated links stay inside staging |
| `SUPER_ADMIN_EMAILS` | the same admins, or fewer |

**Leave unset on staging** — these reach real people or real money:

| Variable | What it does |
|---|---|
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_FROM_NUMBER` | sends SMS to customer phone numbers. Missing any one of the three and the send is skipped. |
| `RESEND_API_KEY` | sends email to customer addresses |
| `STRIPE_SECRET_KEY` | the platform's own Stripe account, used to meter and bill tenants for SMS and AI usage. Not the per-tenant keys in the database. |
| `ANTHROPIC_API_KEY` | billable API calls |
| `SIMPLYBOOK_WEBHOOK_SECRET` | verifies inbound booking webhooks |
| `STRIPE_SMS_METER_EVENT_NAME` / `STRIPE_AI_METER_EVENT_NAME` | meter names for the above |

`URL` is set by Netlify itself. `TENANT_ID` appears in the code as a fallback and
should not be set.

To exercise SMS, email or AI on staging, set the matching test credentials
deliberately for that session rather than leaving production's in place.

## Schema dumps

`db/00_live_schema_dump.sql` is generated from **production**. Keep it that way —
it is the reference for what the live database contains. `npm run schema:check`
compares it against the migration files; see CLAUDE.md for the rule about
verifying behaviour-critical details against the live database rather than these
files.

---

## Migration log

**Pending for production:**
- None.

**Applied to production:**
- Believed current through `db/128_work_log_billing.sql`.
- `db/128_work_log_billing.sql` — billing work log tasks: `order_items.line_text` (a line's text on the invoice) and `work_logs.order_id` (the order a task was billed on; ON DELETE SET NULL). Additive. **Run before the code** (orders, order edit and the invoice read the columns). Check: 2. Applied to staging 2026-12-29 (2). Applied to production 2026-12-29 (2).
- `db/127_po_project.sql` — a customer PO can be for a project: `purchase_orders.project_id` (optional) and a check that only customer POs have one. A PO with a project only takes lines of orders for that project. Additive. Needs db/126. **Run before the code** (the PO list reads the column). Check: 1, 1. Applied to staging 2026-12-29 (1, 1). Applied to production 2026-12-29 (1, 1).
- `db/126_projects.sql` — projects per customer: new table `projects`, `orders.project_id` and `work_logs.project_id` (both optional), a trigger so a customer's projects follow the customer's branch, and the work log branch reference (db/125) made checkable at commit like every other branch reference, so the account merge can move work logs. Additive, no column dropped or renamed. **Run before the code** (the Projects button, customer merge and customer delete read the new table). Step 1 (read only): `SELECT condeferrable FROM pg_constraint WHERE conname = 'work_logs_branch_fk'` → false. Check: true, 2, 1, true (see the file). Applied to staging 2026-12-29 (step 1: false; check true, 2, 1, true). Applied to production 2026-12-29 (step 1: false; check true, 2, 1, true).
- `db/125_work_logs.sql` — the Work log: new table `work_logs` (tasks per customer: date, description, minutes / running clock, billable, rate) and a trigger so a customer's logs follow the customer's branch. Additive. The Work log page is off for every account until turned on, so order with the code doesn't matter; run it first anyway. Check: `SELECT to_regclass('work_logs') IS NOT NULL, (SELECT count(*) FROM pg_trigger WHERE tgname = 'customer_work_logs_follow_branch' AND NOT tgisinternal)` → true, 1. Applied to staging 2026-12-27 (true, 1). Applied to production 2026-12-27 (true, 1).
- `db/124_customer_purchase_orders.sql` — purchase orders from customers: `purchase_orders.customer_id` (po_type 'inbound'), `order_items.purchase_order_id`, a type/customer check, the PO-number unique index split (per account for supplier POs, per customer for customer POs), and a trigger so a customer's POs follow the customer's branch. Additive. **Run AFTER the code is live**: the old code recreated the account-wide index on every PO request. Run step 1 (read only) first. Check: 2, 2, 0, 1, 1. Applied to staging 2026-12-27 (step 1: old index present, 5 outbound; check 2, 2, 0, 1, 1). Applied to production 2026-12-27 after the code went live (check 2, 2, 0, 1, 1).
- `db/117_account_merge.sql` (amended 2026-12-27) — the PO-number clash fix only touches supplier POs (a customer's PO number is the customer's own). Only `account_merge_preview()` and `account_merge()` change. Re-run the whole file. Check: `SELECT prosrc LIKE '%x.po_type = ''outbound''%' FROM pg_proc WHERE proname = 'account_merge'` → true. Re-run on staging 2026-12-27 (check: true). Re-run on production 2026-12-27 (check: true).
- `db/123_search_with_every_account.sql` — adds 'search' to every account's page list (Search is its own module now, with every account). Users' own page lists unchanged. Run step 1 (read only), then the file, before or with the code. Check: count of accounts without it → 0. Merged-away accounts are skipped. Applied to staging 2026-12-27 (0). Applied to production 2026-12-27 (0).
- `db/122_branch_employee_code_suffix.sql` — `branches.employee_code_suffix` (nullable, 1–5 capitals/digits): a branch's ending for new employee codes (EMP012-J). Fills it in for branches merged in earlier whose suffixed codes share one ending. Existing employee codes are never changed. Run step 1 (read only) first, then the file, before the code and before the db/117 re-run. Check: data_type `text`; constraint count 1; the branches listed by step 1 now carry their ending. Applied to staging 2026-12-23 (column 1). Applied to production 2026-12-23 (1, true).
- `db/117_account_merge.sql` (amended 2026-12-23, second time) — a merged-in branch whose employee codes got the clash ending keeps that ending as its own (`employee_code_suffix`). Needs db/122 first. Only `account_merge()` changes. Re-run the whole file. Check: `SELECT prosrc LIKE '%employee_suffix_kept%' FROM pg_proc WHERE proname = 'account_merge'` → true. Re-run on staging 2026-12-23 (check: true). Re-run on production 2026-12-23 (check: true).
- `db/121_branch_color.sql` — `branches.stripe_color` (nullable text, `#rrggbb`), a branch's own colour for its records' stripes. Additive. The app reads it through `to_jsonb(b)`, so it works before the column exists (every branch then uses its theme's colour); saving a colour needs it. Run before or with the code, staging first. Check: `SELECT data_type FROM information_schema.columns WHERE table_name = 'branches' AND column_name = 'stripe_color'` → text; `SELECT count(*) FROM pg_constraint WHERE conname = 'branches_stripe_color_chk'` → 1. Applied to staging 2026-12-23 (data_type text). Applied to production 2026-12-23 (text, 1).
- `db/117_account_merge.sql` (amended 2026-12-23) — a regular user only in the receiving account with no branch chosen (which means every branch) becomes a member of the receiving account's own branches, so the merged-in branches stay hidden from them. New `user_branches` rows only. Only `account_merge()` changes. Re-run the whole file, staging first. Check: `SELECT prosrc LIKE '%receiving_only_pinned%' FROM pg_proc WHERE proname = 'account_merge'` → true. Re-run on staging 2026-12-23 (check: true). Re-run on production 2026-12-23 (check: true).
- `db/117_account_merge.sql` (amended 2026-12-22, after it went live) — an account admin of the merged-in account becomes an account admin of the receiving one, also when already a user there; no one is made branch admin any more. Only `account_merge()` changes. Re-run the whole file. Check: `SELECT prosrc LIKE '%''role'', CASE WHEN m.role = ''tenant_admin'' THEN ''tenant_admin''%' FROM pg_proc WHERE proname = 'account_merge'` → true. Re-run on staging 2026-12-22 (check: true). Re-run on production 2026-12-22 (check: true).
- `db/120_branch_admins_to_members.sql` — branch admins become members of their branch (the role is not offered any more; column and value kept so it can return). Same branches and pages per person; nothing else changes. Run with or after the code. Applied to staging 2026-12-22 (4 rows: Test_2 ×3, Admin user; no triggers; check 0). Applied to production 2026-12-22 (no branch admins, no triggers; nothing to change).
- `db/119_user_shortcuts.sql` — quick-access shortcuts per user and account on the server (were per browser), so they follow the person to every device. New table only. Run before the code. Applied to staging 2026-12-22 (check: true; 6 rows by then, from use). Applied to production 2026-12-22 (check: true, 0).
- `db/118_job_title_null_cleanup.sql` — turns the job title text "null" (from saving an employee with no title) back into no title, on employees and in the title list. Touches job_title only. Run after the employees.mjs fix is deployed, so it can't come back. Applied to staging 2026-12-22 (check: 0, 0). Applied to production 2026-12-22 (triggers as expected; check: 0, 0).
- `db/117_account_merge.sql` — the account merge (SuperAdmin → Merge accounts only): `tenants.merged_into/merged_at`, `account_merges`, three references made checkable at commit (still checked on every normal save), `account_merge_preview()`, `account_merge()` (proves the receiving account's records unchanged, else undoes everything), `tenant_after_merges()` for old employee links. Additive; nothing runs until a SuperAdmin confirms a merge. Run before the code. Applied to staging 2026-12-22 (re-run after the text-id fix; check: true, 2, 5, 3). Amended 2026-12-22 (settable suffix for clashing employee codes and PO numbers; never empty): re-run on staging 2026-12-22 (check: true, 2, 5, 3, suffix true). Amended again 2026-12-22 (sort, theme and break settings carried to the branch as whole pairs; the first staging merge stopped on branches_partner_sort_chk): re-run on staging 2026-12-22 (check: 5, true). Amended again 2026-12-22 (user_shortcuts: a user's row in the receiving account wins; the preview counts only rows that move): re-run on staging 2026-12-22 (keep filter has user_shortcuts: true). Applied to production 2026-12-22 (check: true, 2, 5, 3, true).
- `db/116_order_cost_move_safeguard.sql` — extends the db/113 guard to the four functions that can rewrite recorded order costs (`blv_set_order_item_amounts`, `_compat_mirror_cost`, `after_product_cost_history_change`, `after_shipping_cost_history_change`; live bodies from staging 2026-12-21 + one guard line), and makes the customer and supplier moves prove no order amount changed. SQL only, no code change. Run its BEFORE md5 check first on each database. Applied to staging and production 2026-12-21 (md5 matched on both; check 4, 2 on both).
- `db/112_branch_move_customer.sql` — the move tool, part 1: `order_number_history`, `branch_moves`, `branch_check_total()`, `branch_move_customer()`. Additive (new tables and functions); nothing runs until an admin moves a customer. Run before the code. Applied to staging 2026-12-17 (check: true, true, 2, 0). Applied to production 2026-12-20 (check: true, true, 2, 0).
- `db/113_payroll_move_safeguard.sql` — the payroll safeguard: `calculate_time_entry_totals` and `recalculate_time_entries_on_salary_change` replaced with their live bodies (read from staging 2026-12-17) plus one guard line, so a branch move or account merge never recalculates recorded hours or pay; `payroll_fingerprint()` proves it. Run its BEFORE check first (both functions plain). Normal saves unchanged. Applied to staging 2026-12-17 (before: false, v, NULL on both; after: 2, 2). Applied to production 2026-12-20 after verifying production's function bodies identical to staging's (md5 04fab0f0…/060e4656…); check 2, 2.
- `db/114_branch_move_employee.sql` — the move tool, part 2: `branch_move_employee()`. Needs db/112 and db/113. Applied to staging 2026-12-17 (check: 1). Applied to production 2026-12-20 (check: 1).
- `db/115_branch_move_supplier.sql` — the move tool, part 3: `branch_move_supplier()` (a shared supplier's records from one branch to another; supply orders renumbered, old numbers kept). Needs db/112. Applied to staging 2026-12-20 (check: 1). Applied to production 2026-12-20 (check: 1).
- `db/111_branch_features.sql` — `user_branches.features` (jsonb, NULL = the person's account features): feature access per branch per person. Additive; every row stays NULL, so nothing changes. Login and the branch checks read it (with a fallback before it exists), so run it before the code. Applied to staging and production 2026-12-17 (check: jsonb, YES on both).
- `db/109_branch_report_functions.sql` — `costs_all_for`, `revenue_profit_surplus_for`, `customer_product_monthly_for`: per-branch copies of the report views (the views are unchanged; Power BI reads them). Additive. The app calls them only while a narrower branch selection is active, so with one branch nothing depends on them; still run before the code. Applied to staging 2026-12-17 (check: rps_diff 0, cpm_diff 0 on real data). Applied to production 2026-12-17 (rps_diff 0, cpm_diff 0).
- `db/110_branch_stock_function.sql` — `product_stock_for`: per-branch copy of the `product_stock` view (the view is unchanged). Additive. Warehouse, Supply chain and the product stock popup call it while a narrower branch selection is active, so run it before the code. Applied to staging 2026-12-17 (check: stock_diff 0, branch_sum_diff 0 on real data). Applied to production 2026-12-17 (stock_diff 0, branch_sum_diff 0).
- `db/108_cash_edit_off_by_default.sql` — applied 2026-12-17 to staging and production (no code change); Andreas pasted the check: column_default false on both.
- `db/107_audit_checks.sql` — applied 2026-12-17 before merge; Andreas pasted the check: checks 83, with_problems 0, broken 0 (production data clean on all cross-account and branch checks).
- `db/106_restore_tenants_booking_slug.sql` — applied 2026-12-16 (no code change) so the Power BI model "BLV reports" refreshes again; Andreas pasted the check: column_back 1. Do not drop `tenants.booking_slug` without updating Power BI first.
- `db/105_order_prefix.sql` — applied 2026-12-16 before merge (PR #68); Andreas pasted the check: plain 12, plain_supply 3, prefix_column 1.
- `db/104_order_numbers_per_branch.sql` — applied 2026-12-16 before merge (PR #68), the before-check skipped (the unique keys would have refused a duplicate); Andreas pasted the check: counters 46 = expected 46, triggers 2, old_keys_left 0.
- `db/103_customer_type_from_label.sql` — 2026-12-16 (PR #68): production had nothing to repair; Andreas pasted the check: label_types 0.
- `db/102_branch_from_parent.sql` — applied 2026-12-16 before merge (PR #68); Andreas pasted the check: inheriting 28.
- `db/101_booking_page_per_branch.sql` — applied 2026-12-15 before merge (PR #67); Andreas pasted the check: account_links 5, branch_links 5, links_not_copied 0, new_keys 2. `tenants.booking_slug` and the old per-account key stay until the pass before a second branch.
- `db/100_clear_single_branch_values.sql` — applied 2026-12-15 before merge (PR #66); Andreas pasted the check: single_branch_values 0.
- `db/99_order_page_per_branch.sql` — applied 2026-12-15 before merge (PR #66); Andreas pasted the check: new_keys 2, config_without_branch 0, products_without_branch 0. The old per-account keys stay until the pass before a second branch.
- `db/98_branch_sort_defaults.sql` — applied 2026-12-15 before merge (PR #61); Andreas pasted the check: columns 6, constraints 3, overrides 0.
- `db/97_branch_theme.sql` — applied 2026-12-15 before merge (PR #60); Andreas pasted the check: columns 2, branch_themes 0.
- `db/96_timezone_per_account.sql` — applied 2026-12-15 before merge (PR #59); Andreas pasted the checks: no New York in any function, view or default; all 23 accounts resolve their own timezone (BLV MIAMI and BLV JERSEY on New York).
- `db/95_user_branches.sql` — applied 2026-12-14 before merge (PR #58); Andreas pasted the check: 0 access rows, 0 break overrides, 23 branches = 23 accounts.
- `db/93_branch_backfill.sql`, `db/94_branch_not_null.sql` — applied 2026-12-14 before merge (PR #57); Andreas pasted both checks: 0 rows without a branch, `branch_id` NOT NULL on all but `contact_messages`.
- `db/92_branches.sql` — applied 2026-12-14 before merge (PR #55); Andreas pasted the check result: `branch_id` on all 57 tables.
- `db/91_supplier_order_tracking_number.sql` — applied 2026-12-14 before merge (PR #50), reported run by Andreas; column not independently verified.
- `db/90_cash_earlier_weeks.sql` — applied 2026-12-13 before merge (PR #42), reported run by Andreas; column not independently verified.
- `db/89_user_list_sort.sql` — applied 2026-12-10 before merge (PR #34), reported run by Andreas; table not independently verified.
- `db/88_order_due_date.sql` — applied 2026-12-10 before merge (PR #31), reported run by Andreas on staging and production; column not independently verified.
- `db/87_employee_external_pages.sql` — applied 2026-12-10 before merge (PR #27); verified all 91 employees have `external_pages = '{}'`.
- `db/86_employee_language.sql` — applied 2026-12-10 before merge; confirmed by the 2026-12-10 schema dump (`language text DEFAULT 'es' NOT NULL`).
- `db/85_order_stock_removed.sql` — applied 2026-12-08, column verified (boolean, default false); `fk_warehouse_deliveries_order_id` verified ON DELETE CASCADE.
- `db/84_cash_edit_rights.sql` — applied 2026-12-08, column verified (boolean, default true).
- `db/83_drop_supplier_receipt_trigger.sql` — applied 2026-12-07, trigger verified gone.
- `db/82_cash_transaction_log.sql` — applied 2026-12-06, all 11 columns verified.
- `db/81_production_shortages.sql` — applied 2026-11-29.
- `db/80_time_approval_sort.sql` — applied 2026-11-26, constraint verified.
- `db/79_overnight_shift_breaks.sql` — applied 2026-11-26, checksum verified before and after.
- Verified against the live database on 2026-11-24: `db/75_breaks_outside_shift.sql`
  and `db/78_break_duration_minutes.sql`.
- There is no migration ledger in the database, so everything below 75 is inferred
  from the files rather than confirmed. CLAUDE.md explains why that matters and how
  to check a specific object. Building that ledger is Phase 0 of the tenant-isolation
  roadmap.

**Not migrations** (unnumbered on purpose, never run as part of a deploy):
- `db/audit_cross_tenant.sql` — read-only cross-tenant reference check
- `db/check_break_minutes_vs_rows.sql` — read-only break-total diagnostic
