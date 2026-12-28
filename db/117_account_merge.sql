-- db/117_account_merge.sql
-- Branch model: merge one account into another as a branch (or several branches)
-- of it, intact. Built for BLV JERSEY -> BLV MIAMI and rehearsed on staging with
-- Demo Company 2 -> Demo Company first. Run only from the SuperAdmin Merge accounts
-- screen (netlify/functions/account-merge.mjs), never on a schedule; nothing here
-- runs by itself.
--
-- The guarantee (Andreas, 2026-12-21), checked inside the transaction before it
-- commits, else everything is undone:
--   * every existing row of the RECEIVING account is byte-identical afterwards
--     (only new rows are added, plus the decisions confirmed on screen: the
--     receiving branches' order prefixes);
--   * every row of the MERGED-IN account arrives with only its account id changed,
--     apart from the clash fixes listed in the preview (joined job titles and
--     product categories, renamed partners/suppliers, suffixed employee codes and
--     PO numbers, its branches' name/prefix and carried-over settings);
--   * the account and branch checks of audit_checks() (db/107) are no worse.
-- Recorded pay and order costs cannot be recalculated: the db/113 + db/116 guard is
-- on for the whole merge.
--
-- What stays with the old account (account-level, never mixed): billing settings,
-- module quotas, usage history, payment providers, provider connections, AI usage,
-- integration logs, terminal callbacks, reminder rules, the old order counters, and
-- message templates / custom field definitions whose key the receiving account
-- already has. Its products stay too when p_options.products = 'leave' (only allowed
-- while nothing of the account refers to them).
--
-- People: an account admin stays an account admin (Andreas, 2026-12-22, replacing
-- "branch admin" of 2026-12-17): an admin of the old account becomes an admin of the
-- receiving one, also when already a user there (the one change to a receiving row;
-- memberships are outside the fingerprint proof). A user only in the old account
-- becomes a regular user of the receiving one, a member of the merged branches only,
-- with their old features. A user in both keeps the receiving membership untouched
-- and gets the merged branches with the old account's features. A regular user only in
-- the receiving account with no branch chosen (= every branch) becomes a member of the
-- receiving branches, so the merged ones stay hidden from them (Andreas, 2026-12-23;
-- new rows only, the second exception besides the admin promotion). Old employee links keep working through
-- account_merges (utils/employee-auth.mjs, employee-session.mjs).
--
-- Afterwards the old account is empty except for what stays, marked merged_into, and
-- nobody can log into it (it has no members).
--
-- Requires db/107, db/113, db/116, db/122. Safe to re-run (creates and replaces only).

-- ── 1. Bookkeeping ───────────────────────────────────────────────────────────
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS merged_into uuid REFERENCES tenants(id);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS merged_at timestamptz;

CREATE TABLE IF NOT EXISTS account_merges (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  from_tenant     uuid        NOT NULL UNIQUE REFERENCES tenants(id),
  into_tenant     uuid        NOT NULL REFERENCES tenants(id),
  options         jsonb,
  report          jsonb,
  merged_by       uuid,
  merged_by_name  text,
  merged_at       timestamptz NOT NULL DEFAULT now()
);

-- ── 2. Three references checked at the end of the transaction, like the branch
-- references already are. Normal saves are still checked on every statement
-- (INITIALLY IMMEDIATE); only a transaction that asks (SET CONSTRAINTS ... DEFERRED)
-- gets them checked at commit.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
            WHERE conname IN ('product_cost_history_tenant_product_fk', 'time_entry_breaks_entry_fk', 'user_branches_branch_fk')
              AND NOT condeferrable LOOP
    EXECUTE format('ALTER TABLE %s ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE', r.tbl, r.conname);
  END LOOP;
END $$;

-- ── 3. Tables, and how each is treated ───────────────────────────────────────
-- Every base table with tenant_id, minus the ones handled separately or left behind.
CREATE OR REPLACE FUNCTION account_merge_tables(p_kind text) RETURNS TABLE (sch text, tbl text)
LANGUAGE sql STABLE AS $$
  SELECT c.table_schema::text, c.table_name::text
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
   WHERE c.column_name = 'tenant_id' AND c.table_schema IN ('public', 'pos')
     AND c.table_name NOT IN ('tenant_memberships', 'users', 'branches')
     AND (p_kind = 'all'
          OR (p_kind = 'moved' AND c.table_name NOT IN (
                'tenant_billing_settings', 'tenant_module_quotas', 'usage_snapshots_monthly',
                'tenant_payment_providers', 'provider_connections', 'order_counters', 'tenant_order_counters',
                'ai_usage_log', 'sync_runs', 'webhook_events', 'external_events', 'terminal_callbacks',
                'reminder_rules')))
   ORDER BY 1, 2
$$;

-- Rows of a moved table that do not move (clash with the receiving account), as an
-- extra WHERE on alias t. Products are decided by the options.
CREATE OR REPLACE FUNCTION account_merge_keep_filter(p_tbl text, p_into uuid, p_products text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_tbl
    WHEN 'message_templates' THEN format(
      'NOT EXISTS (SELECT 1 FROM message_templates x WHERE x.tenant_id = %L AND x.template_key = t.template_key AND x.channel = t.channel)', p_into)
    WHEN 'tenant_custom_field_defs' THEN format(
      'NOT EXISTS (SELECT 1 FROM tenant_custom_field_defs x WHERE x.tenant_id = %L AND x.field_key = t.field_key)', p_into)
    -- One row per user and account (db/119): a user's own row in the receiving account wins.
    WHEN 'user_shortcuts' THEN format(
      'NOT EXISTS (SELECT 1 FROM user_shortcuts x WHERE x.tenant_id = %L AND x.user_id = t.user_id)', p_into)
    WHEN 'products'             THEN CASE WHEN p_products = 'leave' THEN 'false' ELSE 'true' END
    WHEN 'product_cost_history' THEN CASE WHEN p_products = 'leave' THEN 'false' ELSE 'true' END
    WHEN 'tenant_hidden_products' THEN CASE WHEN p_products = 'leave' THEN 'false' ELSE 'true' END
    WHEN 'product_boms'         THEN CASE WHEN p_products = 'leave' THEN 'false' ELSE 'true' END
    ELSE 'true'
  END
$$;

-- ── 4. Preview: everything the screen shows before anything happens ──────────
CREATE OR REPLACE FUNCTION account_merge_preview(p_from uuid, p_into uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  f tenants; i tenants;
  counts jsonb := '{}'; staying jsonb := '{}';
  r record; n bigint; mv bigint;
  ui_diff text[];
BEGIN
  SELECT * INTO f FROM tenants WHERE id = p_from;
  SELECT * INTO i FROM tenants WHERE id = p_into;
  IF f.id IS NULL OR i.id IS NULL THEN RAISE EXCEPTION 'account not found'; END IF;

  FOR r IN SELECT * FROM account_merge_tables('all') LOOP
    EXECUTE format('SELECT count(*) FROM %I.%I WHERE tenant_id::text = $1', r.sch, r.tbl) INTO n USING p_from::text;
    IF n > 0 THEN
      IF EXISTS (SELECT 1 FROM account_merge_tables('moved') m WHERE m.sch = r.sch AND m.tbl = r.tbl) THEN
        -- Only the rows that actually move (account_merge_keep_filter); the rest stay.
        EXECUTE format('SELECT count(*) FROM %I.%I t WHERE t.tenant_id::text = $1 AND (%s)', r.sch, r.tbl,
                       account_merge_keep_filter(r.tbl, p_into, 'move')) INTO mv USING p_from::text;
        IF mv > 0 THEN counts := counts || jsonb_build_object(r.tbl, mv); END IF;
        IF n - mv > 0 THEN staying := staying || jsonb_build_object(r.tbl, n - mv); END IF;
      ELSE
        staying := staying || jsonb_build_object(r.tbl, n);
      END IF;
    END IF;
  END LOOP;

  SELECT array_agg(k ORDER BY k) INTO ui_diff
    FROM (SELECT key AS k FROM jsonb_each(COALESCE(f.ui_config, '{}'))
          UNION SELECT key FROM jsonb_each(COALESCE(i.ui_config, '{}'))) keys
   WHERE k <> 'theme' AND (f.ui_config -> k) IS DISTINCT FROM (i.ui_config -> k);

  RETURN jsonb_build_object(
    'from', jsonb_build_object('id', f.id, 'name', f.name, 'business_type', f.business_type,
      'currency', f.default_currency, 'language', f.default_language, 'locale', f.default_locale,
      'timezone', f.default_timezone, 'features', f.features, 'merged_into', f.merged_into,
      'pin_lock', f.pin_lock_enabled, 'idle_logout', f.idle_logout_minutes),
    'into', jsonb_build_object('id', i.id, 'name', i.name, 'business_type', i.business_type,
      'currency', i.default_currency, 'language', i.default_language, 'locale', i.default_locale,
      'timezone', i.default_timezone, 'features', i.features, 'merged_into', i.merged_into,
      'pin_lock', i.pin_lock_enabled, 'idle_logout', i.idle_logout_minutes),
    'features_only_from', (SELECT COALESCE(jsonb_agg(x), '[]') FROM jsonb_array_elements_text(COALESCE(f.features, '[]')) x
                            WHERE NOT COALESCE(i.features, '[]') ? x),
    'ui_config_differs', COALESCE(to_jsonb(ui_diff), '[]'),
    'invoice_config_differs', f.invoice_config IS DISTINCT FROM i.invoice_config,
    'counts', counts,
    'staying', staying,
    'from_branches', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'prefix', b.order_prefix,
                         'name_taken', EXISTS (SELECT 1 FROM branches x WHERE x.tenant_id::text = p_into::text AND x.name = b.name)) ORDER BY b.created_at), '[]')
                        FROM branches b WHERE b.tenant_id::text = p_from::text),
    'into_branches', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'prefix', b.order_prefix) ORDER BY b.created_at), '[]')
                        FROM branches b WHERE b.tenant_id::text = p_into::text),
    'clashes', jsonb_build_object(
      'employee_codes', (SELECT COALESCE(jsonb_agg(DISTINCT e.employee_code), '[]') FROM employees e
                          WHERE e.tenant_id::text = p_from::text AND e.employee_code IS NOT NULL
                            AND EXISTS (SELECT 1 FROM employees x WHERE x.tenant_id::text = p_into::text AND x.employee_code = e.employee_code)),
      'job_titles_joined', (SELECT COALESCE(jsonb_agg(j.name), '[]') FROM employee_job_titles j WHERE j.tenant_id::text = p_from::text
                              AND EXISTS (SELECT 1 FROM employee_job_titles x WHERE x.tenant_id::text = p_into::text AND x.name = j.name)),
      'partners', (SELECT COALESCE(jsonb_agg(p.name), '[]') FROM partners p WHERE p.tenant_id::text = p_from::text
                     AND EXISTS (SELECT 1 FROM partners x WHERE x.tenant_id::text = p_into::text AND x.name = p.name)),
      'suppliers', (SELECT COALESCE(jsonb_agg(s.name), '[]') FROM suppliers s WHERE s.tenant_id::text = p_from::text
                      AND EXISTS (SELECT 1 FROM suppliers x WHERE x.tenant_id::text = p_into::text AND lower(x.name) = lower(s.name))),
      -- Only POs to suppliers: a customer's PO number is the customer's own, unique
      -- per customer (db/124), and never clashes or changes. (po_outbound_only)
      'po_numbers', (SELECT COALESCE(jsonb_agg(po.po_number), '[]') FROM purchase_orders po WHERE po.tenant_id::text = p_from::text
                       AND po.po_type = 'outbound'
                       AND EXISTS (SELECT 1 FROM purchase_orders x WHERE x.tenant_id::text = p_into::text AND x.po_type = 'outbound' AND x.po_number = po.po_number)),
      'categories_joined', (SELECT count(*) FROM product_categories c WHERE c.tenant_id::text = p_from::text
                              AND EXISTS (SELECT 1 FROM product_categories x WHERE x.tenant_id::text = p_into::text
                                            AND x.name = c.name AND x.category_type = c.category_type)),
      -- Blocking: the same outside system linked to both accounts.
      'blocking', jsonb_build_object(
        'bookings', (SELECT count(*) FROM bookings b WHERE b.tenant_id::text = p_from::text AND b.external_booking_id IS NOT NULL
                       AND EXISTS (SELECT 1 FROM bookings x WHERE x.tenant_id::text = p_into::text AND x.external_provider = b.external_provider
                                     AND x.external_booking_id = b.external_booking_id)),
        'booking_customer_links', (SELECT count(*) FROM booking_customer_links b WHERE b.tenant_id::text = p_from::text
                       AND EXISTS (SELECT 1 FROM booking_customer_links x WHERE x.tenant_id::text = p_into::text AND x.external_provider = b.external_provider
                                     AND x.external_customer_id = b.external_customer_id)),
        'pos_locations', (SELECT count(*) FROM pos.pos_locations b WHERE b.tenant_id::text = p_from::text
                       AND EXISTS (SELECT 1 FROM pos.pos_locations x WHERE x.tenant_id::text = p_into::text AND x.provider = b.provider
                                     AND x.provider_account_id = b.provider_account_id AND x.location_id = b.location_id)))),
    'products', jsonb_build_object(
      'count', (SELECT count(*) FROM products WHERE tenant_id::text = p_from::text),
      'referenced', (SELECT count(*) FROM products p WHERE p.tenant_id::text = p_from::text AND (
           EXISTS (SELECT 1 FROM order_items x JOIN orders o ON o.id = x.order_id WHERE x.product_id = p.id AND o.tenant_id::text = p_from::text)
        OR EXISTS (SELECT 1 FROM order_items_suppliers x WHERE x.product_id = p.id AND x.tenant_id::text = p_from::text)
        OR EXISTS (SELECT 1 FROM warehouse_deliveries x WHERE x.product_id = p.id AND x.tenant_id::text = p_from::text)
        OR EXISTS (SELECT 1 FROM labor_production x WHERE x.product_id = p.id AND x.tenant_id::text = p_from::text)
        OR EXISTS (SELECT 1 FROM inventory_units x WHERE x.product_id = p.id AND x.tenant_id::text = p_from::text)
        OR EXISTS (SELECT 1 FROM customer_product_offers x WHERE x.product_id = p.id AND x.tenant_id::text = p_from::text)
        OR EXISTS (SELECT 1 FROM order_page_products x WHERE x.product_id = p.id AND x.tenant_id::text = p_from::text)))),
    'users', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'email', u.email, 'role', m.role,
                 'in_into', im.user_id IS NOT NULL, 'into_role', im.role) ORDER BY u.name), '[]')
                FROM tenant_memberships m JOIN users u ON u.id = m.user_id
                LEFT JOIN tenant_memberships im ON im.user_id = m.user_id AND im.tenant_id::text = p_into::text
               WHERE m.tenant_id::text = p_from::text AND m.role <> 'super_admin'),
    'checks_now', (SELECT COALESCE(sum(bad_rows) FILTER (WHERE bad_rows > 0), 0) FROM audit_checks())
  );
END $$;

-- ── 5. The merge ─────────────────────────────────────────────────────────────
-- p_options: { into_prefixes: {branch_id: 'M'}, from_prefixes: {branch_id: 'J'}, code_suffix: 'J',
--              from_names: {branch_id: 'Jersey'}, products: 'move' | 'leave' }
CREATE OR REPLACE FUNCTION account_merge(p_from uuid, p_into uuid, p_options jsonb,
                                         p_by uuid, p_by_name text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  f tenants; i tenants;
  r record; m record; b record;
  v_products text := COALESCE(p_options ->> 'products', 'move');
  v_filter text;
  before_checks bigint; after_checks bigint;
  from_branch_ids uuid[]; into_branch_ids uuid[];
  lost bigint; extra bigint;
  v_suffix text;
  v_suffixed_branches uuid[];
  v_report jsonb;
BEGIN
  IF p_from = p_into THEN RAISE EXCEPTION 'choose two different accounts'; END IF;
  SELECT * INTO f FROM tenants WHERE id = p_from FOR UPDATE;
  SELECT * INTO i FROM tenants WHERE id = p_into FOR UPDATE;
  IF f.id IS NULL OR i.id IS NULL THEN RAISE EXCEPTION 'account not found'; END IF;
  IF f.merged_into IS NOT NULL THEN RAISE EXCEPTION 'that account has already been merged'; END IF;
  IF i.merged_into IS NOT NULL THEN RAISE EXCEPTION 'the receiving account has itself been merged away'; END IF;
  IF v_products NOT IN ('move', 'leave') THEN RAISE EXCEPTION 'products must be move or leave'; END IF;
  IF v_products = 'leave' AND ((account_merge_preview(p_from, p_into) -> 'products' ->> 'referenced')::int) > 0 THEN
    RAISE EXCEPTION 'products can only stay behind while nothing in the account refers to them';
  END IF;

  SELECT COALESCE(array_agg(id), '{}') INTO from_branch_ids FROM branches WHERE tenant_id::text = p_from::text;
  SELECT COALESCE(array_agg(id), '{}') INTO into_branch_ids FROM branches WHERE tenant_id::text = p_into::text;
  IF cardinality(from_branch_ids) = 0 THEN RAISE EXCEPTION 'the account has no branch to merge'; END IF;

  SET CONSTRAINTS ALL DEFERRED;
  PERFORM branch_move_payroll_begin();     -- db/113 + db/116: nothing is recalculated
  SELECT COALESCE(sum(bad_rows) FILTER (WHERE bad_rows > 0), 0) INTO before_checks FROM audit_checks();

  -- a) Clash fixes on the merged-in side only, before anything is fingerprinted.
  DELETE FROM employee_job_titles j WHERE j.tenant_id::text = p_from::text
     AND EXISTS (SELECT 1 FROM employee_job_titles x WHERE x.tenant_id::text = p_into::text AND x.name = j.name);
  DELETE FROM product_categories c WHERE c.tenant_id::text = p_from::text
     AND EXISTS (SELECT 1 FROM product_categories x WHERE x.tenant_id::text = p_into::text AND x.name = c.name AND x.category_type = c.category_type);
  -- The suffix as set on screen; else the merged-in branch's prefix; else B2. Never empty.
  v_suffix := upper(COALESCE(NULLIF(trim(p_options ->> 'code_suffix'), ''),
                             NULLIF(trim(p_options -> 'from_prefixes' ->> (from_branch_ids[1])::text), ''),
                             NULLIF(trim((SELECT order_prefix FROM branches WHERE id = from_branch_ids[1])), ''), 'B2'));
  IF v_suffix !~ '^[A-Z0-9]{1,5}$' THEN RAISE EXCEPTION 'the code suffix must be 1-5 letters or digits'; END IF;
  -- The branches whose employees got the ending keep it as their own for new
  -- employees (db/122; Andreas, 2026-12-23). (employee_suffix_kept)
  WITH suffixed AS (
    UPDATE employees e SET employee_code = e.employee_code || '-' || v_suffix
     WHERE e.tenant_id::text = p_from::text AND e.employee_code IS NOT NULL
       AND EXISTS (SELECT 1 FROM employees x WHERE x.tenant_id::text = p_into::text AND x.employee_code = e.employee_code)
    RETURNING e.branch_id)
  SELECT COALESCE(array_agg(DISTINCT branch_id), '{}') INTO v_suffixed_branches FROM suffixed;
  UPDATE partners p SET name = p.name || ' (' || f.name || ')'
   WHERE p.tenant_id::text = p_from::text AND EXISTS (SELECT 1 FROM partners x WHERE x.tenant_id::text = p_into::text AND x.name = p.name);
  UPDATE suppliers s SET name = s.name || ' (' || f.name || ')'
   WHERE s.tenant_id::text = p_from::text AND EXISTS (SELECT 1 FROM suppliers x WHERE x.tenant_id::text = p_into::text AND lower(x.name) = lower(s.name));
  UPDATE purchase_orders po SET po_number = po.po_number || '-' || v_suffix
   WHERE po.tenant_id::text = p_from::text AND po.po_type = 'outbound'
     AND EXISTS (SELECT 1 FROM purchase_orders x WHERE x.tenant_id::text = p_into::text AND x.po_type = 'outbound' AND x.po_number = po.po_number);

  -- b) Fingerprints of every row of both accounts (account id and updated_at left
  --    out: the one changes by design, the other is stamped by any update).
  CREATE TEMP TABLE merge_before (origin text, tbl text, h text) ON COMMIT DROP;
  CREATE TEMP TABLE merge_after  (tbl text, h text) ON COMMIT DROP;
  FOR r IN SELECT * FROM account_merge_tables('all') LOOP
    EXECUTE format('INSERT INTO merge_before SELECT ''into'', %L, md5((to_jsonb(t) - ''tenant_id'' - ''updated_at'')::text) FROM %I.%I t WHERE t.tenant_id::text = $1',
                   r.tbl, r.sch, r.tbl) USING p_into::text;
    IF EXISTS (SELECT 1 FROM account_merge_tables('moved') x WHERE x.sch = r.sch AND x.tbl = r.tbl) THEN
      v_filter := account_merge_keep_filter(r.tbl, p_into, v_products);
      EXECUTE format('INSERT INTO merge_before SELECT ''from'', %L, md5((to_jsonb(t) - ''tenant_id'' - ''updated_at'')::text) FROM %I.%I t WHERE t.tenant_id::text = $1 AND (%s)',
                     r.tbl, r.sch, r.tbl, v_filter) USING p_from::text;
    END IF;
  END LOOP;

  -- c) The merged-in branches: name and prefix as confirmed, and the old account's
  --    own theme, timezone, breaks and sorts as the branch's values where they differ
  --    from the receiving account's (a branch value already set is kept).
  FOR b IN SELECT * FROM branches WHERE tenant_id::text = p_from::text LOOP
    UPDATE branches SET
      tenant_id    = p_into,
      name         = COALESCE(p_options -> 'from_names' ->> b.id::text, b.name),
      order_prefix = COALESCE(NULLIF(p_options -> 'from_prefixes' ->> b.id::text, ''), b.order_prefix),
      employee_code_suffix = CASE WHEN b.id = ANY (v_suffixed_branches) THEN COALESCE(b.employee_code_suffix, v_suffix)
                                  ELSE b.employee_code_suffix END,
      -- Theme is a pair too (branches_theme_chk, db/97): both or neither.
      theme_skin   = CASE WHEN b.theme_skin IS NOT NULL THEN b.theme_skin
                          WHEN (f.ui_config -> 'theme') IS DISTINCT FROM (i.ui_config -> 'theme')
                           AND f.ui_config -> 'theme' ->> 'overrideSkin' IS NOT NULL
                           AND f.ui_config -> 'theme' ->> 'overrideMode' IN ('dark', 'light')
                          THEN f.ui_config -> 'theme' ->> 'overrideSkin' END,
      theme_mode   = CASE WHEN b.theme_skin IS NOT NULL THEN b.theme_mode
                          WHEN (f.ui_config -> 'theme') IS DISTINCT FROM (i.ui_config -> 'theme')
                           AND f.ui_config -> 'theme' ->> 'overrideSkin' IS NOT NULL
                           AND f.ui_config -> 'theme' ->> 'overrideMode' IN ('dark', 'light')
                          THEN f.ui_config -> 'theme' ->> 'overrideMode' END,
      default_timezone = COALESCE(b.default_timezone,
                           CASE WHEN f.default_timezone IS DISTINCT FROM i.default_timezone THEN f.default_timezone END),
      break_flexible_enabled = CASE WHEN b.break_fixed_minutes IS NOT NULL OR b.break_flexible_enabled IS NOT NULL THEN b.break_flexible_enabled
                                    WHEN (f.break_flexible_enabled, f.break_fixed_minutes) IS DISTINCT FROM (i.break_flexible_enabled, i.break_fixed_minutes)
                                     AND f.break_flexible_enabled IS NOT NULL AND f.break_fixed_minutes IS NOT NULL
                                    THEN f.break_flexible_enabled END,
      break_fixed_minutes    = CASE WHEN b.break_fixed_minutes IS NOT NULL OR b.break_flexible_enabled IS NOT NULL THEN b.break_fixed_minutes
                                    WHEN (f.break_flexible_enabled, f.break_fixed_minutes) IS DISTINCT FROM (i.break_flexible_enabled, i.break_fixed_minutes)
                                     AND f.break_flexible_enabled IS NOT NULL AND f.break_fixed_minutes IS NOT NULL
                                    THEN f.break_fixed_minutes END,
      -- Each sort group is stored as a pair, both set or both empty (branches_*_sort_chk,
      -- db/98): a branch already set keeps its pair; otherwise the old account's pair is
      -- carried over whole where it differs and is a value branches allow.
      default_customer_sort    = CASE WHEN b.default_customer_sort IS NOT NULL THEN b.default_customer_sort
                                      WHEN (f.default_customer_sort, f.customer_sort_use_custom) IS DISTINCT FROM (i.default_customer_sort, i.customer_sort_use_custom)
                                       AND f.default_customer_sort IN ('name', 'owed') AND f.customer_sort_use_custom IS NOT NULL
                                      THEN f.default_customer_sort END,
      customer_sort_use_custom = CASE WHEN b.default_customer_sort IS NOT NULL THEN b.customer_sort_use_custom
                                      WHEN (f.default_customer_sort, f.customer_sort_use_custom) IS DISTINCT FROM (i.default_customer_sort, i.customer_sort_use_custom)
                                       AND f.default_customer_sort IN ('name', 'owed') AND f.customer_sort_use_custom IS NOT NULL
                                      THEN f.customer_sort_use_custom END,
      default_partner_sort     = CASE WHEN b.default_partner_sort IS NOT NULL THEN b.default_partner_sort
                                      WHEN (f.default_partner_sort, f.partner_sort_use_custom) IS DISTINCT FROM (i.default_partner_sort, i.partner_sort_use_custom)
                                       AND f.default_partner_sort IN ('name', 'owed') AND f.partner_sort_use_custom IS NOT NULL
                                      THEN f.default_partner_sort END,
      partner_sort_use_custom  = CASE WHEN b.default_partner_sort IS NOT NULL THEN b.partner_sort_use_custom
                                      WHEN (f.default_partner_sort, f.partner_sort_use_custom) IS DISTINCT FROM (i.default_partner_sort, i.partner_sort_use_custom)
                                       AND f.default_partner_sort IN ('name', 'owed') AND f.partner_sort_use_custom IS NOT NULL
                                      THEN f.partner_sort_use_custom END,
      time_approval_sort       = CASE WHEN b.time_approval_sort IS NOT NULL THEN b.time_approval_sort
                                      WHEN (f.time_approval_sort, f.time_approval_sort_desc) IS DISTINCT FROM (i.time_approval_sort, i.time_approval_sort_desc)
                                       AND f.time_approval_sort IN ('name', 'code', 'salary', 'role', 'recent') AND f.time_approval_sort_desc IS NOT NULL
                                      THEN f.time_approval_sort END,
      time_approval_sort_desc  = CASE WHEN b.time_approval_sort IS NOT NULL THEN b.time_approval_sort_desc
                                      WHEN (f.time_approval_sort, f.time_approval_sort_desc) IS DISTINCT FROM (i.time_approval_sort, i.time_approval_sort_desc)
                                       AND f.time_approval_sort IN ('name', 'code', 'salary', 'role', 'recent') AND f.time_approval_sort_desc IS NOT NULL
                                      THEN f.time_approval_sort_desc END
    WHERE id = b.id;
  END LOOP;
  -- The receiving branches' prefixes, only as confirmed on screen.
  UPDATE branches SET order_prefix = NULLIF(p_options -> 'into_prefixes' ->> id::text, '')
   WHERE tenant_id::text = p_into::text AND id = ANY (into_branch_ids)
     AND (p_options -> 'into_prefixes') ? id::text;

  -- d) Every row moves: only its account id changes.
  FOR r IN SELECT * FROM account_merge_tables('moved') LOOP
    v_filter := account_merge_keep_filter(r.tbl, p_into, v_products);
    -- %L: an untyped literal takes the column's own type (some tables keep the
    -- account id as text, most as uuid).
    EXECUTE format('UPDATE %I.%I t SET tenant_id = %L WHERE t.tenant_id::text = %L AND (%s)',
                   r.sch, r.tbl, p_into::text, p_from::text, v_filter);
  END LOOP;

  -- e) People. An account admin stays an account admin (Andreas, 2026-12-22): an
  --    admin of the old account becomes an admin of the receiving one, also when
  --    already a user there. Account admins span every branch, so their branch rows
  --    are left as they are. Everyone else is a member of the branches they get.
  FOR m IN SELECT * FROM tenant_memberships WHERE tenant_id::text = p_from::text AND role <> 'super_admin' LOOP
    IF NOT EXISTS (SELECT 1 FROM tenant_memberships WHERE tenant_id::text = p_into::text AND user_id = m.user_id) THEN
      -- Only in the old account: the same role in the receiving account; a regular
      -- user is limited to the merged branches (its own branch rows, now moved, or
      -- all of them).
      INSERT INTO tenant_memberships
      SELECT (jsonb_populate_record(NULL::tenant_memberships,
                to_jsonb(m) || jsonb_build_object('tenant_id', p_into,
                  'role', CASE WHEN m.role = 'tenant_admin' THEN 'tenant_admin' ELSE 'tenant_user' END))).*;
      IF m.role <> 'tenant_admin' AND NOT EXISTS (SELECT 1 FROM user_branches WHERE tenant_id::text = p_into::text AND user_id = m.user_id
                                                                              AND branch_id = ANY (from_branch_ids)) THEN
        INSERT INTO user_branches (tenant_id, user_id, branch_id, role)
        SELECT p_into, m.user_id, x, 'member' FROM unnest(from_branch_ids) x;
      END IF;
    ELSIF m.role = 'tenant_admin' THEN
      -- In both, admin of the old account: admin of the receiving one too.
      UPDATE tenant_memberships SET role = 'tenant_admin'
       WHERE tenant_id::text = p_into::text AND user_id = m.user_id AND role = 'tenant_user';
    ELSE
      -- In both, a user of the old account: the receiving membership is untouched.
      -- Unless they are an admin of the receiving account (every branch already),
      -- they keep exactly the branches they had there and get the merged ones with
      -- the old account's features.
      IF NOT EXISTS (SELECT 1 FROM tenant_memberships WHERE tenant_id::text = p_into::text AND user_id = m.user_id
                                                         AND role IN ('tenant_admin', 'super_admin')) THEN
        IF NOT EXISTS (SELECT 1 FROM user_branches WHERE tenant_id::text = p_into::text AND user_id = m.user_id
                                                     AND NOT (branch_id = ANY (from_branch_ids))) THEN
          INSERT INTO user_branches (tenant_id, user_id, branch_id, role)
          SELECT p_into, m.user_id, x, 'member' FROM unnest(into_branch_ids) x;
        END IF;
        DELETE FROM user_branches WHERE tenant_id::text = p_into::text AND user_id = m.user_id AND branch_id = ANY (from_branch_ids);
        INSERT INTO user_branches (tenant_id, user_id, branch_id, role, features)
        SELECT p_into, m.user_id, x, 'member', COALESCE(m.features, f.features)
          FROM unnest(from_branch_ids) x;
      ELSE
        DELETE FROM user_branches WHERE tenant_id::text = p_into::text AND user_id = m.user_id AND branch_id = ANY (from_branch_ids);
      END IF;
    END IF;
  END LOOP;
  -- Only in the receiving account, a regular user with no branch chosen: today that
  -- means "every branch", which after the merge would include the merged ones. They
  -- become members of the receiving account's own branches, so they see exactly what
  -- they saw before (Andreas, 2026-12-23). Users with branches chosen already exclude
  -- the merged ones and are left alone. (receiving_only_pinned)
  INSERT INTO user_branches (tenant_id, user_id, branch_id, role)
  SELECT p_into, rm.user_id, x, 'member'
    FROM tenant_memberships rm, unnest(into_branch_ids) x
   WHERE rm.tenant_id::text = p_into::text AND rm.role NOT IN ('tenant_admin', 'super_admin')
     AND NOT EXISTS (SELECT 1 FROM tenant_memberships om WHERE om.tenant_id::text = p_from::text AND om.user_id = rm.user_id)
     AND NOT EXISTS (SELECT 1 FROM user_branches rb WHERE rb.tenant_id::text = p_into::text AND rb.user_id = rm.user_id);
  DELETE FROM tenant_memberships WHERE tenant_id::text = p_from::text AND role <> 'super_admin';
  UPDATE users SET default_tenant_id = p_into WHERE default_tenant_id = p_from;
  UPDATE users SET tenant_id = p_into WHERE tenant_id::text = p_from::text;

  -- f) The old account: marked, kept, with nothing left in it but what stays.
  UPDATE tenants SET merged_into = p_into, merged_at = now() WHERE id = p_from;

  PERFORM set_config('app.branch_move', 'off', true);

  -- g) The proof. Every fingerprint taken in b) must be found again in the receiving
  --    account (nothing lost or changed): all of the receiving account's own rows, and
  --    all of the merged-in rows except its branch access rows, which e) rewrites for
  --    users in both accounts. The receiving account may hold nothing else that is new
  --    except branch access rows.
  FOR r IN SELECT * FROM account_merge_tables('all') LOOP
    EXECUTE format('INSERT INTO merge_after SELECT %L, md5((to_jsonb(t) - ''tenant_id'' - ''updated_at'')::text) FROM %I.%I t WHERE t.tenant_id::text = $1',
                   r.tbl, r.sch, r.tbl) USING p_into::text;
  END LOOP;
  SELECT count(*) INTO lost FROM (
    SELECT tbl, h FROM merge_before WHERE origin = 'into' OR tbl <> 'user_branches'
    EXCEPT ALL SELECT tbl, h FROM merge_after) x;
  SELECT count(*) INTO extra FROM (
    SELECT tbl, h FROM merge_after EXCEPT ALL SELECT tbl, h FROM merge_before) x
   WHERE x.tbl <> 'user_branches';
  IF lost > 0 OR extra > 0 THEN
    RAISE EXCEPTION 'merge check failed: % record(s) would change or go missing, % unexpected; nothing was merged', lost, extra;
  END IF;
  SELECT COALESCE(sum(bad_rows) FILTER (WHERE bad_rows > 0), 0) INTO after_checks FROM audit_checks();
  IF after_checks > before_checks THEN
    RAISE EXCEPTION 'merge check failed: the account and branch checks found % new problem(s); nothing was merged', after_checks - before_checks;
  END IF;

  v_report := jsonb_build_object(
    'rows_checked', (SELECT count(*) FROM merge_before),
    'branches', (SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'prefix', order_prefix)) FROM branches WHERE id = ANY (from_branch_ids)),
    'checks_before', before_checks, 'checks_after', after_checks);
  INSERT INTO account_merges (from_tenant, into_tenant, options, report, merged_by, merged_by_name)
  VALUES (p_from, p_into, p_options, v_report, p_by, p_by_name);
  RETURN v_report;
END $$;

-- An employee link signed for a merged-away account opens the same employee in the
-- account it was merged into (followed to the end of a chain of merges).
CREATE OR REPLACE FUNCTION tenant_after_merges(p_tenant uuid) RETURNS uuid
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE chain(id, depth) AS (
    SELECT p_tenant, 0
    UNION ALL
    SELECT t.merged_into, c.depth + 1 FROM chain c JOIN tenants t ON t.id = c.id
     WHERE t.merged_into IS NOT NULL AND c.depth < 10
  )
  SELECT id FROM chain ORDER BY depth DESC LIMIT 1
$$;

-- Check after running (read only):
--   SELECT to_regclass('account_merges') IS NOT NULL AS merges_table,
--          (SELECT count(*) FROM information_schema.columns WHERE table_name = 'tenants' AND column_name IN ('merged_into', 'merged_at')) AS tenant_columns,
--          (SELECT count(*) FROM pg_proc WHERE proname IN ('account_merge', 'account_merge_preview', 'account_merge_tables',
--                                                          'account_merge_keep_filter', 'tenant_after_merges')) AS functions,
--          (SELECT count(*) FROM pg_constraint WHERE conname IN ('product_cost_history_tenant_product_fk',
--             'time_entry_breaks_entry_fk', 'user_branches_branch_fk') AND condeferrable) AS deferrable_now,
--          (SELECT prosrc LIKE '%code_suffix%' FROM pg_proc WHERE proname = 'account_merge') AS suffix_in_place,
--          (SELECT prosrc LIKE '%receiving_only_pinned%' FROM pg_proc WHERE proname = 'account_merge') AS receiving_users_pinned,
--          (SELECT prosrc LIKE '%employee_suffix_kept%' FROM pg_proc WHERE proname = 'account_merge') AS employee_suffix_kept,
--          (SELECT prosrc LIKE '%x.po_type = ''outbound''%' FROM pg_proc WHERE proname = 'account_merge') AS po_outbound_only;
--   -- expect: true, 2, 5, 3, true, true, true, true
