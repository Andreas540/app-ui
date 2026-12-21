# Branch Model

Dec 14, 2026 · Andreas · Source: https://claude.ai/artifact/WNBu42EoT6HAxAXTtA1eC8 (this file is an export; edit the doc, then re-export)

Running one business as several branches inside a single account: each branch with its own payroll, inventory and numbers, with group-level visibility across all of them.

## Why branches rather than separate accounts

The business runs several branches that each need their own payroll, inventory and numbers, while the owner needs one combined view across all of them — and customers occasionally need to move from one branch to another.

Separate accounts cannot do that. Each account is sealed off from the others, so there is no group view to build a combined P&L from, and moving a customer means physically migrating their rows between accounts. That migration is the problem: a customer's orders point at products, employees and price lists by id, and those ids belong to the old account. The foreign keys in this schema are on `id` alone, not on `(tenant_id, id)`, so a moved row keeps a valid-looking pointer into the account it left. Nothing errors. The data is simply wrong, quietly, until someone opens a report.

Putting branches inside a single account inverts both problems:

- **The group view is the default.** A report with no branch filter is the combined report. It isn't a feature to build.
- **Moving a customer is `UPDATE customers SET branch_id = …`.** One column, reversible, no id rewriting, nothing to migrate.

The decisive property is that it can be introduced without a cutover. Add `branch_id`, backfill every existing row to one branch, and the app behaves exactly as it does today — one branch is indistinguishable from no branches. The second branch gets created when a second branch actually opens. There is no moment where the change either works or data is lost, which is not true of any migration-based alternative.

Throughout this document, **account** means one row in `tenants` and one `tenant_id`; **branch** means a new division inside it, carried by a new `branch_id` column. Account-level isolation is unchanged — branches are a second dimension inside one account, not a replacement for the first.

## The model

**Branches own their operations; the catalog is shared once.** One account keeps one `tenant_id`; `branch_id` is added to everything operational.

```
One account, one tenant_id
┌──────────────────────────────────────────────────────────────────────┐
│ Shared across all branches, no branch_id                             │
│   products · categories · cost history · suppliers · services ·      │
│   BOMs · templates                                                   │
│   account settings · feature set · languages · billing ·            │
│   security policy · users                                            │
└──────────────────────────────────────────────────────────────────────┘
        │                         │                        │
┌───────────────────┐   ┌───────────────────┐   ┌───────────────────┐
│ Miami             │   │ Jersey            │   │ Any further branch│
│ inventory · stock │   │ inventory · stock │   │ same structure,   │
│ employees · time ·│   │ employees · time ·│   │ added whenever    │
│   payroll         │   │   payroll         │   │ one opens         │
│ orders · customers│   │ orders · customers│   │                   │
│ costs · cash ·    │   │ costs · cash ·    │   │                   │
│   counters        │   │   counters        │   │                   │
│ timezone · theme  │   │ timezone · theme  │   │                   │
└───────────────────┘   └───────────────────┘   └───────────────────┘
```

The catalog sits above the branches and is maintained once; each branch owns its own stock, people, money and numbers. Branches draw on the shared layer, never on each other.

### Which tables get `branch_id`

| Area | Tables |
| --- | --- |
| Sales | `orders`, `order_items`, `payments`, `payment_transactions`, `order_payment_links` |
| Customers | `customers`, `bookings`, `contact_messages` |
| People and payroll | `employees`, `time_entries`, `salary_cost_history`, `employee_sessions` |
| Production | `labor_production`, `unit_coverage` |
| Inventory | `inventory_units`, `warehouse_deliveries` |
| Money | `cash_transactions`, `costs`, `costs_recurring`, `supplier_payments` |
| Purchasing | `purchase_orders`, `orders_suppliers`, `order_supplier_stage_events` |
| Numbering | `order_counters`, `tenant_order_counters` |

**Stays shared, no `branch_id`:** `products`, `product_categories`, `product_cost_history`, `product_boms`, `suppliers`, `services`, `message_templates`, `users`, `tenant_memberships`, `tenant_billing_settings`.

Two cases need a decision rather than a default. **Partners** — the partner record is shared like a supplier (decided 2026-12-14), while `partner_payments` and `partner_to_partner_debt_payments` are money and therefore branch-scoped. **POS** — `pos_locations` already holds one row per provider location, so mapping each POS location to a branch is a two-column join and POS sales land in the right branch's numbers without extra plumbing.

The POS tables sit in their own `pos` schema: `pos.pos_locations` plus `pos_catalog`, `pos_categories`, `pos_inventory`, `pos_item_cost`, `pos_order_items` and `pos_payments`. The location-to-branch join covers them all.

### Tables not yet placed

About 40 account tables were missing from the lists above (checked against the schema on 2026-12-14). Most follow their parent or are clearly shared; these are the proposed placements, to confirm before step 1.

| Table | Proposed scope | Why |
| --- | --- | --- |
| `customer_notes`, `customer_messages`, `customer_message_notifications`, `customer_links`, `customer_payment_tokens` | Inherit from the customer | Part of the relationship; move with the customer |
| `customer_product_offers`, `customer_service_offers`, `customer_service_availability` | Inherit from the customer | Customer-specific pricing; "always moves" in the transfer list |
| `returns`, `return_items`, `return_partner_adjustments`, `invoices`, `payment_obligations`, `order_delivery_events`, `order_partners` | Inherit from the order | Money and delivery sit with the order they belong to |
| `order_items_suppliers`, `purchase_order_items` | Inherit from the supply or purchase order | Lines follow their header |
| `booking_participants`, `booking_customer_links` | Inherit from the booking | Part of the booking |
| `time_entry_breaks` | Inherit from the time entry | Part of the shift |
| `cash_transaction_log` | Inherit from the cash entry | Audit trail of that entry |
| `production_shortages` | Branch | Stock shortfall is per location |
| `shipping_cost_history` | Shared | A product cost, like `product_cost_history` |
| `tenant_customer_sort`, `tenant_partner_sort`, `tenant_hidden_customers`, `tenant_hidden_partners` | Branch | Decided 2026-12-14: each branch sorts and hides only what it can see |
| `tenant_hidden_products`, `tenant_custom_field_defs`, `employee_job_titles`, `reminder_rules`, `message_jobs` | Shared | Catalog and configuration |
| `order_page_config`, `order_page_products` | Branch | Decided 2026-12-14: each branch has its own public order page; web orders land in that branch. Built 2026-12-15 (db/99) |
| `service_availability` | Branch | Corrected 2026-12-15: the booking hours of each service, read only by the booking page (not the order page). Services stay shared; each branch sets its own hours. Built with the booking page (db/101) |
| `user_list_sort` | Inherit from the listed item | A person's own drag order; rows follow the customer, partner or order they sort |
| `ai_usage_log`, `usage_snapshots_monthly`, `tenant_module_quotas`, `tenant_payment_providers`, `provider_connections`, `sync_runs`, `webhook_events`, `terminal_callbacks`, `external_events` | Shared | Billing, integrations and system logs |

Features added after this document was written (Pending orders, Supply tracking, the external employee pages, personal drag sorting, the cash change log) need no change to the model. Their lists take the branch filter like any other page.

## Access: two independent axes

Keep *what* a person can do separate from *where* they can do it. Access today is account × role × features, resolved in `resolveAuthz` from `tenant_memberships.role` and `tenant_memberships.features`. Branch is added as a third thing, but deliberately not as a third dimension of the same grid:

- **Features** — which modules and pages a person can reach. Stays account-level. One feature set per person.
- **Branch** — whose data they see. A new `user_branches(tenant_id, user_id, branch_id, role)` table.

Keeping them independent is what stops the admin screen becoming a grid of every page against every branch. Per-branch feature overrides should wait until a real case demands them; one feature set scoped by branch covers nearly everything.

A user with no rows in `user_branches`, or an account-level role, spans all branches. A user with one row is scoped to that branch.

### Feature access per branch (built 2026-12-17)

Needed for the BLV JERSEY merge, so its users keep exactly their Jersey features. A person's branch row can carry their own features for that branch (`user_branches.features`, db/111); empty means the same as their account features, which is every row until an admin sets one. Account Admins span every branch with one set.

- **Menu:** a page shows if the person has it in at least one of their branches (login/verify send the union, and each branch's list).
- **Pages:** with several branches selected, a page asks only for the branches where the person has it (`branchesForPage`, src/lib/branchView.ts). The selector names any selected branch left out ("Not shown here: Jersey"). The Branch field on create forms offers the same branches.
- **Server:** endpoints that serve one area (cash, time, employees, production, stock, reports, bookings lists; `utils/endpoint-features.mjs`) return data only from branches where the person has one of that area's pages. Shared endpoints (customers, orders, payments, partners, suppliers, search) keep branch access only. Account-level features are still not checked on the server at all; that is a separate hardening item.
- **Tenant Admin:** Manage permissions has "Features for: The whole account / <branch>" for a user with access to some branches, with "Same as the account features" per branch. Saving branch access keeps each kept branch's features.

**Decided 2026-12-17 (Andreas):** a BLV JERSEY Account Admin becomes **branch admin of Jersey** at the account merge, not Account Admin of the merged account, so today's boundaries hold.

### A branch-only admin

This works and falls out of the model: one row in `user_branches` with `role = 'admin'`. That person administers their own branch and sees only their own branch's data. It does require the admin settings to be split into two tiers, which the next section covers — without that split there is nothing for a branch admin to administer.

**Built 2026-12-15.** Decided: a branch admin's Tenant Admin shows only what their branch can set for itself: customer and partner sorting (not the shared custom order list), breaks, and the Time Approval sort. There is no "Whole business" option, and every other tab is hidden. Branch access stays with account admins for now. The server allows a branch admin only those actions, each for a branch they administer. With one branch, account admins see the branch picker as soon as a branch has values of its own, so they can always see and clear them.

The table shape is deliberately the same as the existing `time_approval_exclusions` table: account, user, a scoped entity, enforced server-side. The admin UI pattern, the save behaviour and the enforcement point all carry over.

### Enforce it in the query, not the dropdown

Branch scope has to be applied where the data is fetched. Hiding a branch from a picker is a convenience; it does nothing against a stale page, a direct URL carrying a record id, or a request built by hand. Every branch-scoped read and write resolves its permitted branches from `user_branches` server-side, the same way `tenant_id` is resolved from the session rather than taken from the request.

## Settings: account-wide or per-branch

The admin area splits into **Business settings** (account-wide, owner only) and **Branch settings** (per branch, visible to that branch's admin). Every column currently on `tenants` has to be placed in one tier or the other. This classification is the one piece of work here that can't be derived from the model — it has to be decided column by column.

| Setting | Scope | Reasoning |
| --- | --- | --- |
| `business_type` | Account | One business, one vertical |
| `features` | Account | Which modules the business has at all |
| `default_language`, `available_languages` | Account | Staff-facing, follows the business |
| `stripe_customer_id` | Account | One subscription, one bill |
| `pin_lock_enabled`, `pin_length`, `idle_lock_minutes` | Account | Security policy shouldn't be weakened per branch |
| `slug` | Account | Identifies the account |
| `default_timezone` | **Branch** | Branches can be in different zones |
| `ui_config` → theme keys only | **Branch** | Each branch keeps its own look |
| `booking_slug` | **Branch** | Each branch takes its own bookings |
| `default_shipping_method` | **Branch** | Operational, differs by location |
| `default_customer_sort`, `default_partner_sort` | **Branch** | Operational preference |
| Order counters | **Branch** | Each branch needs its own sequence |
| `default_currency` | Account | Decided 2026-12-14: one currency; group totals stay summable |
| `invoice_config` | Account | Decided 2026-12-14: one legal entity, one address; a per-branch address can be added later |
| `default_locale` | Account | Decided 2026-12-14: follows the currency |
| `idle_logout_minutes` | Account | Security policy, like the PIN lock |
| `booking_payment_provider` | **Branch** | Goes with booking_slug |
| `customer_sort_use_custom`, `partner_sort_use_custom` | **Branch** | Go with the default sorts above |
| `break_flexible_enabled`, `break_fixed_minutes` | **Branch** | Decided 2026-12-14: each branch sets whether breaks show on the employees' simple time-entry page, and their length |
| `time_approval_sort`, `time_approval_sort_desc` | **Branch** | Operational preference |
| Cash rights: `can_report_cash`, `can_edit_cash`, `can_view_earlier_cash` (on tenant_memberships) | Account | Decided 2026-12-14: one set of ticks per person; which branch's cash they see follows their branch access |

`ui_config` is not one setting. It holds the whole tenant configuration: labels (what a customer or order is called), payment-type visibility, booking, invoice, page and dashboard setup, UI toggles, employee page settings and the theme. It has to be split key by key. Decided 2026-12-14: everything stays account-wide except the theme and the break settings. A key moves to per-branch only when a real need appears.

### Per-branch settings: one pattern, breaks first

Every setting a branch can change works the same way: the account value, with an optional branch override. Break settings are the pilot, because they are already read in one place (`netlify/functions/utils/break-config.mjs`) and touch both sides of a setting: Tenant Admin saves them, the employees' simple time-entry page shows them, and `time-entry-breaks` enforces them on the server.

- **Storage.** The account keeps its value on `tenants`, as today. `branches` gets the same columns, empty by default; empty means "same as account". A branch stores a value only when it differs, so with one branch nothing is stored and nothing changes.
- **One resolution rule.** Branch value, else account value, else the built-in default. It lives in the setting's existing helper (for breaks, `breakConfigFor(tenant, branch)`, with the branch taken from the employee's home branch), so every caller gets the right answer without knowing branches exist.
- **One registry of overridable settings.** A single list names the settings a branch may override (breaks, theme, sort orders, order page). Tenant Admin and the server both read it. Account-only settings such as currency are simply not on it.
- **Tenant Admin.** Tabs with overridable settings get a branch picker. "Whole business" edits the account values, as today. Picking a branch shows each overridable setting with a "Same as whole business" tick; untick it to set that branch's own value. Settings not on the registry show read-only with a note. A branch admin sees only their own branch and cannot change the whole-business values. With one branch the picker is hidden.
- **Server check.** Saving a branch override is allowed only for an admin of that branch or an account admin, resolved from `user_branches` server-side.

**Decided 2026-12-15 (Andreas): one branch, one set of values.** While an account has one branch there are no branch values: saves go to the account's values (a branch admin's too), no branch picker shows, and db/100 cleared leftovers. What Tenant Admin shows is what applies.

**Later, with the first real second branch:** turn the per-branch settings screens around. List each branch first with the value that actually applies to it, marked own or default. Show the whole-business value below as "Default for branches without their own", marked "not used right now" when every branch has its own. No starting view showing values nobody gets. Presentation only, in the shared picker, for breaks, customer sort, partner sort and the Time Approval sort.

This is built in step 3 (the settings split), with breaks first; theme, sort orders and the order page then follow the same pattern.

### Theme

The existing resolution chain in `src/lib/theme.ts` already has the right shape, so this is an insertion rather than a rebuild. Today it resolves `business_types.config_defaults.theme` policy → the account's `ui_config` → the user's own choice within that policy. Branch goes between account and user:

```
business_type defaults  →  account ui_config  →  branch ui_config  →  user's choice
```

So `coalesce(branch.ui_config, tenant.ui_config)` over the business-type defaults. Two branches with different skins is exactly what two accounts with different skins does today.

Two things to get right:

1. **`getScope()` must key on branch as well as account.** That function exists because one browser switching between accounts leaked a manually-chosen theme from one into another. Branch switching is the identical bug with a different name, and the stored keys (`app-theme:` and `app-theme-skin:`) need the branch in them.
2. **The theme must re-apply on branch switch, not only at login.** Switching branch is an identity change in the same class as logging in as someone else. Applying branch state only on page load means a switch leaves the previous branch's theme on screen until a manual reload.

### Timezone

`default_timezone` becoming per-branch is the setting with the widest reach, because every date boundary in the app derives from it — what counts as today, which day a time entry lands on, where a daily total starts and ends. Branch timezone must be resolved at the same boundary the account timezone is resolved at now, and a report spanning branches in different zones needs an explicit decision about whose day it uses (covered under reporting below).

**Hardcoded timezone in the database comes first.** About eight database objects are believed to still use `America/New_York` instead of the account timezone: the payroll triggers on time entries and salary history, order date-stamping and the POS views. Product cost and shipping cost were already fixed. Per-branch timezones cannot work until these read the branch's zone. This list comes from earlier notes, so it needs a live read-only check (`pg_proc`, `pg_views`) before the timezone step, not a reading of `db/`.

### Branch selector

Decided 2026-12-15: one selector above every page chooses all branches, some, or one. It is built (step 3) and hidden until a user can view two branches.

- **Options.** Only the branches the user may view: every branch for account admins and for users without branch rows, otherwise their own. A user with one branch gets no selector.
- **Memory.** The choice is kept per account and per person, and starts on all branches.
- **Theme.** Exactly one branch in view shows that branch's theme, if it has one. Several branches show the account's theme. Personal theme choices are stored per branch when that branch has its own theme.
- **Server.** The choice travels as the `X-Active-Branches` header. `scope.mjs` narrows to it within the user's access and never widens it.
- **Pages not yet branch-aware (option A).** While a narrower selection is active, a page that does not filter by branch shows a tag saying it shows all branches. A page joins `BRANCH_AWARE_PATHS` once its queries use `scopeFilter`.
- **Timezone.** The same rule: one branch in view uses its timezone, several use the account's (built 2026-12-15, below).
- **Later, per page.** Group views can split totals by branch, or tag each row with its branch's colour or label. Every row already carries its branch, so this is presentation only.

**Sorting per branch (built 2026-12-15).** A branch can override the default sort and the custom-order switch for customers and partners, and Time Approval's starting sort. The custom order list itself stays shared by all branches. A person's own order still comes first, then the custom order, then the default sort.

**To fix when Customers and Partners filter by branch:** a person's own order must count only if it covers entries in view. Today any own order replaces the account's custom order for the whole list, so ordering only Miami customers would cost the Jersey view its custom order.

**Timezone per branch (built 2026-12-15).** A SuperAdmin sets a branch's timezone on the Branches tab, or leaves it as the whole business's. `tz_for(tenant, branch)` (db/96) is the one rule, so no migration was needed. A record's dates use its own branch's zone: orders, payments, supply orders, warehouse rows, and an employee's clock (their home branch). Screens use the zone in view: the app's dates, the booking dashboard and calendar, and POS stats. A person's own timezone choice still comes first. Public booking and order pages, and the product catalog, stay on the account's zone until the order page goes per branch.

## Customer visibility across branches

Whether one branch can see another branch's customers is an explicit account setting, not a consequence of the model. It has two values:

- **Branch-scoped** — a customer is visible only to their own branch. One branch cannot see, search or select another branch's customers. The group view still sees everything.
- **Shared** — all customers are visible to every branch. `customers.branch_id` then means *who owns the relationship*, for reporting, and carries no access meaning.

**Default: branch-scoped.** It is the restrictive choice, and it matches the reason for having branches at all — if every branch should see everything, the branch dimension is doing reporting work only. Loosening this later is easy; tightening it after people have spent months working in each other's customer lists is not.

The setting has a knock-on that is easy to miss: **in branch-scoped mode the cross-branch order cannot arise.** A user in one branch has no way to reach another branch's customer, so a new order simply takes the active branch and there is nothing to override. The "which branch earns this order" question only exists in shared mode, where the answer is the branch doing the work — default to the active branch, show it on the form, allow an override.

**Decided 2026-12-15 (Andreas), replacing the two modes above.** A branch sees its own customers, plus another branch's customers once they have ordered from it. On such a customer it sees only its own orders and what follows from them (payments, what is owed). Example: a Miami customer orders on Jersey's order page; the order is Jersey's, the customer stays Miami's, and a Jersey user sees that customer with Jersey's orders only. The group view sees everything. So cross-branch orders do arise (the public order page reuses a customer by email or phone across the account), and the filtering is per order, done when Customers and the customer detail page become branch-aware (step 6).

**Decided 2026-12-15:** an order from a customer's personal order form (`/order-form/<token>`) goes to the customer's own branch. Built in the pass that makes every create path name its branch.

**Customer side follows the selector (built 2026-12-16).** With some branches in view: Customers lists their own customers plus customers who have ordered from them, with only their orders, payments and returns in the totals; a customer's page shows only their orders, payments and balance (a customer outside them says so); the customer, order and advance-payment pick lists of New Order, Payments and New Booking follow the same rule, and Payments' partner and supplier order lists too. With several branches in view, orders, payments and customers carry a small branch tag. Helpers: `branchesInView`, `branchIn`, `customerVisibleIn` in `scope.mjs`. Every other page still shows all branches and says so (`BRANCH_AWARE_PATHS`).

**Decided 2026-12-16 (Andreas): order numbers per branch.** Each branch numbers its own orders from 1 (short numbers: mobile views are crowded); existing branches keep their numbers. A branch can have a prefix shown in front (M12, J12); without one, numbers show as today, so one-branch accounts see no change. Supply orders have a counter of their own and a marker of their own: S plus the branch prefix (SM3, SJ3). The "hide order numbers" setting stays; presentation options come later.

**Built 2026-12-16:** db/104 (a counter per branch for orders and for supply orders, assigned by the database; unique per branch; the old per-account keys dropped) and db/105 (`branches.order_prefix`, set by a SuperAdmin on the Branches tab; `order_ref()` gives the number as shown). Every screen, export and payment text shows `order_ref`; the app's `orderRef()` falls back to the plain number.

**Booking page per branch (built 2026-12-15, db/101).** Each branch has its own booking link (`branches.booking_slug`) and service hours. Bookings, new customers and orders from a branch's link land in that branch; payment webhooks give the order the booking's branch. Decided: payments stay one set of credentials for the business (each payment still carries its branch). Left for the create-path pass: bookings made in the app (New booking) and the SimplyBook sync.

**Decided 2026-12-15 (Andreas): an advance follows the booking's order.** When a booking made in the app uses a payment on account as an advance, the part used moves to the order's branch, like any payment for an order; a remainder stays on account in its own branch. Built in the create-path pass, with New booking (the booking takes its order's branch, else the form's, else the branch in view).

**Open: the SimplyBook sync** (Andreas, 2026-12-15: decide later). One connection per account; synced bookings, customers and orders name no branch, so they go to the account's only branch, and with two branches the sync refuses to save them. Recommended when it matters: a "synced bookings go to" branch on the connection, unless one SimplyBook account serves several branches (then map its locations).

**Decided 2026-12-15 (Andreas): payments on account go to a chosen branch.** Many payments come from a customer without a specific order (a lump sum toward the balance). Such a payment is directed to one branch. The branches offered are only the ones this customer uses: their own branch plus any branch they have ordered from. One such branch (most customers): no field, it goes there. Two or more: a Branch field lists only those, pre-filled with the branch in view if it is one of them, else the customer's own. A payment for a specific order always follows the order. The database rule (customer's branch) applies only when nothing names a branch. Built in the create-path pass.

**Decided 2026-12-16 (Andreas): moving between branches, with when and what.** After the account merge, customers, employees and suppliers (and whatever else can be) are moved between Miami and Jersey, often because they always belonged to the other branch. The move tool chooses:

- **When**, as with salary, shipping and product cost changes: from the beginning (the whole history), from now (new records only), or from a date, past or future (records from that date; a future date switches by itself). So a customer's and an employee's branch get a dated history, like shipping cost, and a new record takes the branch that applies on its date.
- **What**, as whole groups that cannot be split. Customer: orders (with their payments, returns, delivery events, payment links); payments on account; bookings; the profile (notes, messages, links, saved cards, offers, hours); stock movements, separately. Employee: time entries (with breaks); salary history. Supplier (shared, so its records move): supply orders (with their payments); POs; received stock, separately.
- **Stock may stay behind** (Andreas: inventory may always have been handled by the original branch, and moving it later would wreck the receiving branch's inventory figures). A stock movement in another branch than its order means "fulfilled from that branch's warehouse": the stock tables are the one place a record's branch may differ from its parent's (any branch of the same account). Step 4's checks treat it so; everywhere else a mismatch is an error.
- **Safety:** a per-table preview before confirming; one transaction that runs the step 4 checks on everything it touched and undoes the whole move if anything does not add up.

**Moved orders' numbers (decided 2026-12-16, Andreas):** a moved order is renumbered into the receiving branch's series (J204); its old number is stored, shown small ("was M115") and found by search, so old receipts and conversations can be traced. An order keeps every number it has had, per branch: moving back to a branch it was in restores that number (M115 → J204 → M115), since counters never go back and no other order can take a used number. Moves are fully reversible, numbers included. Order: step 4 (with the stock exception) first, then the move tool, before the account merge.

**Move tool, part 1: customers (built 2026-12-17).** Tenant Admin → Branch moves (Account Admins and SuperAdmins, once there are two branches; a rare admin operation, so not on the customer page, Andreas 2026-12-17): choose the customer. To branch; what moves: Everything (the whole history), From now (the customer and profile only), or From a date (records dated on/after it; a future date is scheduled and applied that day by `scheduled-branch-moves`, hourly). Groups as decided: orders with everything hanging off them (a booking made for an order goes with it), bookings without an order by start date, payments on account, returns without an order and invoices by date, the profile always; the moved orders' stock only when ticked. A live preview shows what moves and what stays before anything changes. `branch_move_customer()` (db/112) does it in one statement and raises, undoing everything, if any branch check of db/107 got worse. Renumbering per the decision: `order_number_history` keeps every number per branch; moving back restores it; search finds old numbers and shows "was M115". Every move is logged in `branch_moves` (shown in the dialog, scheduled ones cancellable) and in the activity log. Employees and suppliers follow with the same shape.

**Move tool, part 2: employees (built 2026-12-17).** Same tab (Customers / Employees). Shifts with their breaks (by work date), salary history rows (by effective date in their branch's timezone), and the employee with their open sessions, always. **Payroll safeguard (db/113, approved by Andreas):** the two payroll recalculation functions fire on any row change, a change of branch or account included, and would recompute old shifts under today's break rules and the new branch's timezone (shown in a test: $80/$160 became $75/$80). A move or merge switches on the transaction-local `app.branch_move`; both functions then leave rows untouched; normal saves never set it. The move also compares `payroll_fingerprint()` before and after and undoes itself on any difference. The Jersey merge uses the same safeguard. After a move, a later edit of an old shift recalculates the normal way (new branch's timezone), as any edit does.

**Move tool, part 3: suppliers' records (built 2026-12-20).** The supplier stays shared and never moves; its records in a chosen from-branch move to another: supply orders (lines, stage history, their payments; renumbered into the receiving branch's supply series, old numbers kept as kind 'supply', restored on moving back, found by supply search), supplier payments without an order, POs with their lines (PO numbers are typed by hand and unique per account, so they keep theirs), and optionally the stock received on the moved supply orders. Everything or From a date; no From now (nothing of the supplier's own to move). `branch_move_supplier()`, db/115.

### The rule that makes moves safe

In branch-scoped mode, moving a customer from one branch to the other would normally blind the losing branch to a customer it has real history with. The orders stay — they carry their own `branch_id` — so the revenue reports remain correct, but the customer record becomes unreachable and the name turns into a dead link in that branch's own order history.

The fix is to split visibility from ownership:

> A branch can see a customer if it **owns** them **or has transacted with** them.

Ownership governs who the customer belongs to and who can edit them. Transaction history governs who can look. In practice that is one extra `EXISTS` against orders on the customer read path, and it means moving a customer never damages the losing branch's records.

That same rule covers the "keep the old branch as view-only" behaviour entirely — it needs no separate mode, because it is what a forward-only move naturally produces.

### Other entities

Leave the rest at their structural defaults for now: products, product categories, suppliers and services shared; employees, inventory, time entries and costs branch-scoped. Customers are the only entity with a genuine business answer in both directions, so they are the only one worth making configurable until a concrete need appears for another.

## Creating records

A record belongs to the branch it was registered in. The only case needing a decision is creating something while the branch filter is set to all branches, because there is no active branch to take.

Three ways that can go, and only one is safe:

1. **Silently default to a home branch.** Don't. Records land somewhere plausible and nobody notices for months. This is the failure mode the rest of this section exists to design out.
2. **Block creation while no branch is selected.** Safe, but irritating for an owner who works mostly in the group view.
3. **Show a required Branch field on the create form.** Pre-filled and read-only when a branch is active; required with no default when it isn't. This is the one to build.

**Built 2026-12-15: the server rule** (`branchForCreate` in `scope.mjs`). A new record with no parent goes to the branch the form names, if the user may see it; otherwise the branch in view (the account's only branch, the one picked in the selector, or the user's only branch); otherwise the save is refused with `BRANCH_REQUIRED`. There is no home branch per user (Andreas, 2026-12-15), so nothing falls back to one. The Branch field shows exactly when several branches are in view, so a refusal means a create path that does not send the field yet.

**Decided 2026-12-15 (Andreas): what the Branch field starts with.** It shows only when several branches are in view. A record tied to a customer (an order, a booking) starts with the customer's own branch, and can be changed; a payment on account follows its own rule above. A record with nothing to go on (a new customer, employee, cost, supplier payment, supply order) starts empty and must be chosen: a pre-filled "first branch" would be the silent default option 1 warns against. When editing, the field shows the record's branch read-only; moving a record to another branch is a separate decision.

**Decided 2026-12-16 (Andreas): the Branch field is always the form's first field**, Payments included (there its choices follow the customer). Tested on New Order and Payments on staging. **For later:** the layout must make it clear at all times which branch the user is in; expected to get easier as more of the UI becomes branch-aware.

### `branch_id` must be NOT NULL

This is what makes option 1 impossible by accident rather than merely discouraged. A nullable `branch_id` eventually produces records that appear in the group total but in no branch view at all — rows that are invisible in exactly the place someone would look for them, and that no branch report will ever surface. Nullable during the backfill, `NOT NULL` immediately after it completes.

### Most records inherit rather than ask

Only root records need a branch chosen. Everything hanging off them takes its parent's branch, which keeps the number of forms carrying a branch picker at about five.

| Record | Branch comes from |
| --- | --- |
| Customer | The form (active branch, or chosen) |
| Order | The form (active branch) |
| Employee | The form |
| Inventory receipt | The form |
| Cost entry | The form |
| Order items | Their order |
| Payments, invoices | Their order |
| Time entries | Their employee |
| Salary cost history | Their employee |
| Labor production | Its branch's production, from the active branch |

One judgement call sits inside this. In shared-customer mode, an order for one branch's customer created while working in another branch should take the **branch doing the work**, not the customer's branch — the branch that fulfils the order is the branch that earns the revenue. Default to the active branch, show it on the form, allow an override.

## Reporting: the group view is the default

A branch filter set to all branches means the query simply doesn't add `branch_id = …`. So the unfiltered query *is* the group report. Total profit, all customers, all employees, combined salaries — these arrive the moment the column exists, because they are the current queries without an extra filter.

Four things don't aggregate cleanly. Each one produces a plausible-looking wrong number rather than an error, which is why they are worth handling before the branch selector reaches existing reports.

**1. Inventory sums in value but not in usefulness.** Total stock across branches is correct for valuation and misleading for operations — ten units at one branch don't help an order at another. The group inventory view should break stock down by branch with a total, not show a total alone. Same data, but its default presentation has to differ from every other report.

**2. Averages and percentages don't sum.** Margin %, average order value, cost per unit — each must be recomputed from the combined numerator and denominator, never averaged across branches. A three-branch margin is not the mean of three margins unless the branches happen to be identical in size. This is the one to watch when adding the selector to existing reports, because code that correctly computes one account's average will look like it still works.

**3. Headcount double-counts anyone working at two branches.** Hours and salary cost stay correct either way, because time entries carry their own branch. Only *counting people* needs care, and how much depends on whether an employee is modelled as belonging to one branch or several.

**4. "Today" differs per branch once they span timezones.** Since `default_timezone` is per-branch, a group daily report has to choose between each branch's own local day — the numbers sum correctly but the time windows differ — and one business timezone, where the windows are comparable but one branch's day gets cut mid-shift. This needs deciding deliberately rather than discovering, though it has no effect at all while every branch sits in the same zone. Deferred (2026-12-14) until a branch in another timezone actually opens.

One thing that works without effort: because products and suppliers are shared, product-level and supplier-level reporting is naturally group-wide. "Sales of product X across all branches" needs no special handling.

## Moving a customer between branches

There are two modes, and they want **opposite defaults** depending on when the move happens.

- **With history (retroactive).** The customer's past orders move too, so both branches' numbers change for past periods.
- **Forward only (prospective).** History stays with the branch that earned it; new records go to the new branch.

For the **initial split**, move the history. Every record is assigned to one branch only because that branch was the backfill default, so that assignment was never meaningful and rewriting it isn't rewriting anything real.

For **every later move**, don't. By then the numbers have been reported, used for payroll and possibly paid commission against. Moving past orders silently changes closed months for two branches at once. Forward-only is the default; history transfer stays available but deliberate.

### The principle that sets the defaults

The dividing line is not paid/unpaid or open/closed. It is **whether the work has been done.**

Work done → the revenue belongs to the branch that did it, and it stays. Work not yet done → nobody has earned anything, so it can be reassigned freely. That gives a defensible answer for every row in the dialog instead of a judgement call per item.

### The default transfer list

| Item | Default | Why |
| --- | --- | --- |
| Customer record, contacts, addresses, notes, custom fields | Always moves | The relationship itself |
| Customer-specific pricing, documents | Always moves | Configuration of the relationship |
| Open orders not yet delivered | **On** | Pending work, nobody has earned it |
| Future bookings | **On** | Pending work |
| Draft or unsent quotes | **On** | Pending work |
| Completed orders and their items | **Off** | Settled history; the branch that did the work earned it |
| Past bookings | **Off** | Settled history |
| Payments and invoices | Follows its order | Money must sit with the order it paid — never a separate choice |
| Partially delivered orders | Never moves | See below |
| Inventory, time entries, payroll, costs | Never moves | Not customer-scoped at all |

The last row is worth stating on the dialog itself, so nobody assumes a customer move touches branch payroll or stock.

**Delivered but unpaid is the case to handle differently.** The old branch earned it, so the order stays — but the new branch now talks to the customer and needs to chase payment. Don't move it; let the *owns or has transacted with* visibility rule cover it. The new branch sees the receivable, the old branch keeps the revenue. Moving it would be the wrong fix for what is really a visibility problem.

**Partially delivered orders should always stay and finish where they started.** This sidesteps a known gap: `orders.delivered_quantity` cannot express which product in a multi-product order was partially delivered, so a clean split of one of these can't be represented even if it were wanted.

The gap is now partly closed: since migration 39, order lines carry their own `order_items.delivered_qty`. Orders from before it were not backfilled and show 0 on every line, so the rule stands: partially delivered orders never move.

### What the dialog needs

1. **A preview before it commits.** Counts and money on both sides — "Moves: 1 customer, 3 open orders, 2 future bookings. Stays: 47 completed orders, $12,400 revenue." Shown before anyone clicks.
2. **A statement that it's reversible.** It is `UPDATE`s on a column, so a wrong move is undone by moving back. Saying so on screen changes how cautiously the operation has to be treated.
3. **A log entry.** Who moved which customer, when, and whether history came along — into `user_activity_log`. The first time a branch manager asks why their month dropped, that log is the answer.

## The initial split

**`branch_id` does not cascade.** This is the one assumption worth killing early: nothing in the database will propagate it. It is a plain column. Foreign key cascades act on deletes and on changes to the *referenced key itself* — they do not carry an unrelated column down a relationship. Setting `customers.branch_id` has no effect whatever on that customer's orders.

So the initial split is an explicit backfill: a sequence of `UPDATE`s walking outward from the customer.

1. `customers` — assigned by whatever rule defines the split (a name list, an existing account, a territory).
2. `orders` — from their customer.
3. `order_items`, `payments`, `bookings` — from their order.
4. `employees` — assigned by hand. A real decision per person.
5. `time_entries`, `labor_production`, `salary_cost_history` — from their employee.
6. `inventory_units`, `costs`, `cash_transactions` — assigned by hand or by rule.

That is the same dependency-walking a physical migration between accounts would need, but it is a fundamentally different risk:

- **Nothing is destroyed.** No row moves, no row is deleted, no id is rewritten. A wrong assignment is corrected by another `UPDATE`.
- **It runs with the app live, and can be checked as it goes.** Every record keeps its correct `tenant_id`, so the app works identically throughout.

### Do it in stages

1. Add `branch_id` as nullable. Create one branch. Backfill every row to it. **Nothing visible changes** — one branch behaves exactly like no branches.
2. Set `NOT NULL`. From here the model is structurally enforced.
3. Create the second branch. Reassign one entity at a time — customers first, then their orders and items, then employees, then inventory — checking reports between each step.
4. Turn on the branch selector per page as each one is verified.

There is no moment of truth in that sequence, which is the main argument for the whole approach. Every other way of separating branches has a point where a mistake is permanent and quiet.

## Merging an existing account into a branch

The second branch does not start empty: one customer runs two accounts today, and the second account becomes a branch of the first. This replaces "create the second branch and reassign" in the stages above. Account A stays the account; account B becomes A's second branch.

**No ids are rewritten.** A whole account moves at once, so everything its rows point at (products, customers, employees, orders) moves with it, and every pointer stays valid. Every row of B gets A's `tenant_id`; its `branch_id` already says "branch B" from the step 2 backfill. This is what made the rejected per-customer transfer hard, and it does not apply here.

### What the merge has to handle

A read-only dry run lists every item below for the two accounts before anything changes.

| Item | What happens |
| --- | --- |
| Catalog duplicates | Both accounts' products, suppliers, services, categories and partners join one shared list. Identical products appear twice until merged, which can happen later. |
| Once-per-account values | Product names, order numbers, the order page row and the counters are unique per account. Each clash is renamed, moved to per-branch numbering, or decided. |
| People in both accounts | A user with logins in both gets two memberships in one account; they become one, with branch access to both branches. |
| B's settings | Timezone, theme, breaks and the other overridable settings become branch B's overrides. This needs the per-branch settings from step 3. |
| Payment providers, slugs, links | A second Stripe connection, booking slug or employee links each need an owner after the merge. |
| Installed app identity | B's installed app (its own name and icon) goes away; see Limits. |

### Deferrable branch references

The step 1 references check that a row's (account, branch) pair exists in `branches`. A merge changes the account on both sides: the branch row and all of B's rows. Checked after each statement, whichever moves first leaves a moment where they disagree, and the merge is refused.

Step 2 therefore makes these references deferrable (`DEFERRABLE INITIALLY IMMEDIATE`). In normal use they still check after every statement. Only the merge transaction asks to check at the end: it moves the branch and all its rows, and at commit every row is verified. One wrong row undoes the whole merge. The alternative, dropping the references during the merge, would leave a window with no protection.

### Order of the merge

1. Steps 2 to 4 are done: every row has a branch, branch access and per-branch settings exist, triggers and the nightly audit run.
2. Dry run: the report of collisions above, resolved one by one with Andreas.
3. The merge, in one transaction with the branch references deferred.
4. The nightly audit and the reports checked straight after.

### Creating a branch (planned, 2026-12-16)

After the first merge, new branches are created in the app: Branches tab, SuperAdmin only at first (billing and module quotas may follow a branch), account admins later. It asks for a name (and lets the original branch be renamed, so the account reads as e.g. "BLV" with branches "Miami" and "Jersey"), an order-number prefix for every branch once there are two or more, optional own settings (timezone, theme, breaks, booking link, order page; otherwise the whole business's), and which users have access. A branch can be deleted only while it has no records at all. Built after step 4, the remaining pages and per-branch feature access; the BLV JERSEY merge and the move tool use the same setup.

**Built 2026-12-17.** Branches tab (SuperAdmin): New branch asks for a name and a prefix, plus a prefix for every existing branch that has none (all in one transaction); timezone, theme and access are set on the same tab afterwards. Delete only while no table with a `branch_id` column has a row on the branch (read from the database), never the last branch. Before it, every insert path was checked against the database's rule that a row needs a branch once there are two: manual stock entries and units got a Branch field; the stock reset works per branch; support messages and the shared partner sort and hide lists take the branch in view or the account's first branch.

**Quick Sales cart across a branch switch (left as is, Andreas 2026-12-17):** the cart lives outside the page and survives a branch switch; products are shared, so the items stay valid, and the sale goes to the branch chosen at checkout (silently the one in view when one is selected). Possible later: always show "Sale goes to: <branch>" in the cart, marked when the branch changed since the first item.

**Booking sync (interim, until the sync's branch is decided):** new customers from SimplyBook go to the account's first branch, bookings follow their customer's branch, and a booking's order follows the booking.

### The account merge (built 2026-12-21)

SuperAdmin → **Merge accounts** is the only way a merge runs (Andreas: never without his explicit say or a controlled screen): pick the two accounts, read the comparison (business type, currency, language, locale, modules only the merged-in account has, account settings and invoice settings that differ, blocking links to the same outside system, the nightly checks), see what moves and what stays, the clash fixes, products (bring or leave; leave only while unreferenced), people, branch names and order-number prefixes (receiving branches may stay without one), tick the Power BI, settings and snapshot acknowledgements, type the merged-in account's name, confirm.

`account_merge()` (db/117) is one transaction: the db/113 + db/116 guard is on (no pay or order cost recalculated); every row's fingerprint (account id and updated_at left out) is taken before; every row of every table with an account id moves except account-level ones (billing, quotas, usage, payment providers and connections, AI usage, integration logs, reminder rules, old counters, and templates or custom fields whose key the receiving account has); afterwards every receiving-account fingerprint and every merged-in one must be found again (only branch access rows of users in both accounts may be rewritten), else everything is undone; the account and branch checks may not get worse. The merged-in branches take the old account's theme, timezone, breaks and sorts as their own where they differ. Users only in the old account become users of the receiving account limited to the merged branches (its admin as branch admin); users in both keep their receiving membership untouched and get the merged branches with the old account's features. The old account is kept, marked `merged_into`, with no members; `tenant_after_merges()` lets old employee links open the same employee in the receiving account. Tested locally with clashes, a user in both, a stale shift and a sabotage trigger (refused, nothing kept).

### BLV JERSEY into BLV Miami (decided 2026-12-16, Andreas)

BLV JERSEY becomes a branch of BLV Miami, intact; to users it is one account with two branches, Miami and Jersey. Afterwards customers, employees and suppliers are re-homed one by one with the move tool, so the merge itself classifies nothing.

What BLV JERSEY holds (production, 2026-12-16): 17 employees, 237 time entries, 170 breaks, 31 salary history rows, 78 employee page sessions, 5 job titles, 2 cash entries, 2 524 activity log rows, 2 user memberships, 4 module quotas, 1 branch (its product rows are ignored, Andreas). Everything else is empty.

- **Move, don't copy.** Every Jersey row already carries Jersey's only branch (db/93). The merge moves that branch row and every row on it to Miami's account in one transaction (branch references deferred, checked at commit): ids unchanged, nothing rewritten. Check after: no rows left under BLV JERSEY; every moved row's branch belongs to Miami.
- **Archive:** a database snapshot right before, and the emptied BLV JERSEY account kept, deactivated.
- **Join, not move:** job titles join Miami's list by name; module quotas stay with BLV JERSEY (Miami's apply).
- **Settings:** Jersey's breaks, theme and timezone become the Jersey branch's own values; account-wide values (currency, language, locale) are compared with Miami's first.
- **Employee codes** may clash with Miami's: renumber or prefix. **Employees' time-entry links must keep working (decided 2026-12-16, Andreas: important).** They are signed for BLV JERSEY's account id. After the merge, a link signed for a merged-away account is recognised through a record of the move (old account → new account) and opens the same employee in BLV Miami, so the 17 employees notice nothing and nobody re-sends links. Their open sessions carry on too (the session rows move with them). Tested before the merge with a real Jersey link on staging.
- **Access stays as it is:** the 2 users keep exactly their Jersey features, now on the Jersey branch; anyone in both accounts keeps each account's features on that branch. This needs **feature access per branch per person** (new), and with several branches in view a page shows data only from the branches where the person has that page's feature. It depends on every page following the selector (the remaining-pages pass).

## Enforcement and verification

Branch is a second filter needing the same discipline `tenant_id` needs. The account filter is currently written out by hand at every query site — 728 of them across 125 function files (2026-12-14) — and it has held up, but it has held up on discipline rather than on structure. Repeating that for a second dimension is the main avoidable mistake available here.

**Build the single filter helper first, before the second branch exists.** The reason there are over 700 hand-written filters is that there was never one place to put one. A branch filter resolved in one helper, applied wherever branch-scoped data is read or written, costs very little while there is exactly one branch and nothing can go visibly wrong — and it is the only version of this that stays correct at ten branches.

The tenant-isolation plan already calls for the same thing: a `withTenant()` helper for new code. Neither exists yet. Build one helper that resolves account and branch together, so the two plans share one place instead of adding two.

### Inheritance triggers

Because an order's branch is *allowed* to differ from its customer's branch by design, nothing stops a bug putting an order item in a different branch from its order. A `BEFORE INSERT` trigger on the strict child tables that copies the parent's `branch_id` makes children unable to disagree, regardless of what the application sends.

This belongs in the database rather than in application code. The invariant is absolute — an order item is always in its order's branch — and an invariant that never has an exception is cheaper to enforce once in a trigger than to remember at every write site.

### Scheduled audit checks

A read-only `SELECT` of consistency checks, run nightly as a scheduled function, mailing out only when it returns rows. The checks that matter:

- Order items whose `branch_id` differs from their order's
- Payments and invoices whose branch differs from their order's
- Time entries and salary history whose branch differs from their employee's
- Any row with a `NULL` `branch_id` in a table where the column is meant to be set
- Any `branch_id` pointing at a branch belonging to a different account

That last check matters more than it looks: it is the one that catches a branch id leaking across the account boundary, which is the one class of error the branch model introduces that didn't previously exist.

The same script is how the initial backfill gets verified in the first place — run it after each stage of the split, before moving to the next.

A read-only cross-account audit already exists: `db/audit_cross_tenant.sql`, 54 checks. The branch checks belong in the same script, so one nightly run covers both boundaries.

**Built 2026-12-16 (db/107, scheduled-audit.mjs).** `audit_checks()` runs the 54 cross-account checks and 29 branch checks, each on its own (a broken check reports itself instead of stopping the run). Nightly at 07:00 UTC; silent when clean, an email to the SuperAdmins when a check finds rows or fails. The branch checks follow the move-tool decisions: records that move as a group must share a branch (an order with its lines, payments, returns, deliveries and links; a booking with its order and payment records; a time entry with its breaks; a supply order with its lines, stage events and payments; a customer with their profile records). Not checked, by decision: stock vs its order, orders vs their customer, time entries vs their employee (these may differ after a dated move). A branch from another account or a missing branch cannot be stored at all (db/92, db/94).

## Limits

**Installed app identity cannot differ per branch.** `app_name`, `app_icon_192`, `app_icon_512` and `favicon` are PWA identity, and a PWA installs per origin. Colours, skins and everything inside the app can differ per branch instantly. The home-screen icon and the installed app name cannot, because the browser installed one app from one URL.

This is the one thing the model cannot give for free. Branches currently run as separate accounts, installed as separate apps with their own icons, lose that on merging — every branch would share one installed identity. The escape hatch is a subdomain per branch, which restores separately installable apps, but that is infrastructure rather than a setting.

**A bug in the branch filter exposes data inside one account.** Account-level protections cannot catch it, because both branches are the same account as far as `tenant_id` is concerned. This is the trade for never having to migrate anything, and it is the argument for the filter helper and the nightly audit rather than an argument against the model.

**Stock cannot be in two places.** Once inventory is branch-scoped, moving stock between branches needs a real stock-transfer feature. That is legitimate functionality for a multi-branch business rather than a workaround, but it does not exist today and the model creates the need for it.

**Employees spanning branches need a decision.** Time entries carry their own branch, so a person working at two branches is representable. But whether an employee *belongs* to one branch or several determines how payroll reports group, and the answer has to be chosen rather than defaulted. Decided 2026-12-14: each employee has one home branch; a shift at another branch is recorded there through the time entry's own branch, so headcount never double-counts.

**Separate legal entities would still want separate accounts.** If a branch ever becomes its own company with its own books, the branch model is not the end state. It does make that split easier rather than harder — carving a clean branch dimension apart is far simpler than dividing one undifferentiated account — but it is worth knowing that this is a model for branches of one business, not for a group of companies.

## Sizing and build order

About **2–3 days** to reach a working single-branch state that changes nothing visible, then incremental work per page. The stock transfer is separate and only needed when a second branch actually holds stock.

| Step | Size | Notes |
| --- | --- | --- |
| `branches` table, `branch_id` columns, nullable | 2–3 h | Additive, no behaviour change |
| The branch filter helper | 3–4 h | Build before the second branch exists |
| Backfill to one branch, then `NOT NULL` | 2–3 h | App behaves identically throughout |
| `user_branches` + branch admin UI | 4–6 h | Reuses the `time_approval_exclusions` pattern |
| Settings tier split (Business / Branch) | 4–6 h | The column-by-column classification |
| Theme and timezone per branch | 3–4 h | Insert a layer into the existing chain |
| Inheritance triggers + audit checks | 3–4 h | Verifies the backfill as well |
| Branch selector, per page | small, each | Incremental, rides along with normal work |
| Customer move dialog | 1 day | Only needed once two branches exist |
| Stock transfer between branches | 1–2 days | Defer until actually needed |

### Order

1. Schema and the filter helper. Nothing is visible yet, and nothing can break, because there is one branch and every query returns what it returns today.
2. Backfill, then `NOT NULL`. The model is now structurally enforced with one branch in it.
3. `user_branches`, the admin UI and the settings split. Still one branch, so still nothing visibly different.
4. Triggers and the nightly audit. Verification is in place *before* a second branch creates anything to verify.
5. Create the second branch and reassign, one entity at a time, checking reports between steps.
6. Roll the branch selector out page by page.
7. Build the customer move dialog once real cross-branch moves are needed. Build stock transfer when stock actually needs to move.

Two additions to this order, from the check against the code on 2026-12-14: the open placements were decided on 2026-12-14 (see the tables above), and fix the hardcoded database timezones (Settings → Timezone) before the per-branch timezone work in step 3. Step 5 is the account merge (Merging an existing account into a branch), and step 2 makes the branch references deferrable for it.

Steps 1–4 are reversible and invisible. The first irreversible-feeling moment is step 5, and even that is `UPDATE`s on one column rather than a migration — which is the whole point of choosing this over moving data between accounts.
