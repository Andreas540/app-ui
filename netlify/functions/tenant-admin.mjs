// netlify/functions/tenant-admin.mjs
import jwt from 'jsonwebtoken'
import { normalizeBreakConfig } from './utils/break-config.mjs'
import {
  BRANCH_ADMIN_ACTIONS, BRANCH_COLORS, BRANCH_SETTING_KEYS, BRANCH_VALUE_SAVES, hasSeveralBranches, loadAdminBranchIds,
  overriddenSettings, resolvePageBranch, validTheme, validTimezone,
} from './utils/branch-settings.mjs'
import { syncOrderStock } from './utils/order-stock.mjs'
import { firstBranchId, customerVisibleIn } from './utils/scope.mjs'

// Keeps the break-options tab working on tenants whose DB predates db/76_break_options.sql.
async function ensureBreakSchema(sql) {
  await Promise.all([
    sql`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS break_flexible_enabled BOOLEAN   NOT NULL DEFAULT true`.catch(() => {}),
    sql`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS break_fixed_minutes    INTEGER[] NOT NULL DEFAULT '{}'::integer[]`.catch(() => {}),
  ])
}

// Keeps the Security tab working on tenants whose DB predates db/77_security_settings.sql.
async function ensureSecuritySchema(sql) {
  await sql`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS idle_logout_minutes INTEGER NOT NULL DEFAULT 90`.catch(() => {})
}

// Keeps the sorting feature working on tenants whose DB predates 70_sorting_settings.sql.
async function ensureSortingSchema(sql) {
  await Promise.all([
    sql`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS default_customer_sort    TEXT    NOT NULL DEFAULT 'name'`.catch(() => {}),
    sql`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS default_partner_sort     TEXT    NOT NULL DEFAULT 'name'`.catch(() => {}),
    sql`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS customer_sort_use_custom BOOLEAN NOT NULL DEFAULT false`.catch(() => {}),
    sql`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS partner_sort_use_custom  BOOLEAN NOT NULL DEFAULT false`.catch(() => {}),
    sql`CREATE TABLE IF NOT EXISTS tenant_customer_sort (tenant_id UUID NOT NULL, customer_id UUID NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, customer_id))`.catch(() => {}),
    sql`CREATE TABLE IF NOT EXISTS tenant_partner_sort  (tenant_id UUID NOT NULL, partner_id  UUID NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, partner_id))`.catch(() => {}),
    // The sorting queries join these, and Sorting may be opened before Hide/Delete ever is.
    sql`CREATE TABLE IF NOT EXISTS tenant_hidden_customers (tenant_id UUID NOT NULL, customer_id UUID NOT NULL, PRIMARY KEY (tenant_id, customer_id))`.catch(() => {}),
    sql`CREATE TABLE IF NOT EXISTS tenant_hidden_partners  (tenant_id UUID NOT NULL, partner_id  UUID NOT NULL, PRIMARY KEY (tenant_id, partner_id))`.catch(() => {}),
  ])
}

// Product categories, subcategories and variants (product_categories), and the
// products column that holds each type's value. Products store the name itself,
// so a rename rewrites both, and a value in use cannot be deleted.
const PRODUCT_LIST_COLUMNS = {
  category: 'product_category',
  subcategory: 'product_subcategory',
  variant: 'variant',
  variant_2: 'variant_2',
}

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return cors(200, {})
  if (event.httpMethod === 'GET') return handleGet(event)
  if (event.httpMethod === 'POST') return handlePost(event)
  return cors(405, { error: 'Method not allowed' })
}

async function handleGet(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })

    const sql = neon(DATABASE_URL)

    // Get userId and tenantId from JWT token
    const authInfo = getUserAndTenantFromToken(event)
    if (!authInfo) return cors(403, { error: 'Authentication required' })

    const { userId, tenantId } = authInfo

    // Check if user is super_admin OR tenant_admin for this tenant. A SuperAdmin
    // impersonating a user of the account gets exactly that user's Admin (actingAs).
    const { isSuperAdmin, isTenantAdmin, actingUserId } = await actingAs(sql, event, userId, tenantId)

    // Not an account admin: a branch admin may still use their branch's settings (below).
    const branchAdminOf = (!isSuperAdmin && !isTenantAdmin)
      ? await loadAdminBranchIds(sql, { tenantId, userId: actingUserId })
      : null
    if (branchAdminOf && branchAdminOf.length === 0) {
      return cors(403, { error: 'Tenant admin access required' })
    }

    const params = new URL(event.rawUrl || `http://x${event.path}`).searchParams
    const action = params.get('action')

    // A branch admin: only their own branch's settings (utils/branch-settings.mjs).
    // With one branch there is one set of values, the account's, which are theirs.
    if (branchAdminOf) {
      if (!BRANCH_ADMIN_ACTIONS.GET.has(action)) return cors(403, { error: 'Tenant admin access required' })
      const single = !(await hasSeveralBranches(sql, tenantId))
      if (action !== 'getBranches' && !(single && !params.get('branch_id'))
          && !branchAdminOf.includes(params.get('branch_id'))) {
        return cors(403, { error: 'Only your own branch' })
      }
    }

    // Get all users in the tenant with their permissions
    if (action === 'getTenantUsers') {
      // Get tenant's available features and geo defaults
      const tenant = await sql`
        SELECT features, default_language, default_currency, default_timezone, default_locale
        FROM tenants
        WHERE id = ${tenantId}
        LIMIT 1
      `

      const tenantFeatures = tenant[0]?.features || []

      // Get all users in this tenant
      const users = await sql`
        SELECT
          u.id,
          u.email,
          u.name,
          tm.role,
          tm.features,
          u.active,
          u.preferred_language,
          u.preferred_currency,
          u.preferred_timezone
        FROM users u
        JOIN tenant_memberships tm ON tm.user_id = u.id
        WHERE tm.tenant_id = ${tenantId}
        ORDER BY u.email ASC
      `

      return cors(200, {
        users: users,
        tenantFeatures: tenantFeatures,
        tenantGeo: {
          default_language: tenant[0]?.default_language || 'en',
          default_currency: tenant[0]?.default_currency || 'USD',
          default_timezone: tenant[0]?.default_timezone || 'UTC',
          default_locale:   tenant[0]?.default_locale   || 'en-US',
        },
      })
    }

    if (action === 'getInvoiceConfig') {
      const tenant = await sql`
        SELECT invoice_config FROM tenants WHERE id = ${tenantId} LIMIT 1
      `
      return cors(200, { invoiceConfig: tenant[0]?.invoice_config || null })
    }

    if (action === 'getBookingConfig') {
      // The booking link belongs to a branch (db/101).
      const branchId = await resolvePageBranch(sql, tenantId, params.get('branch_id'))
      if (!branchId) return cors(400, { error: 'branch_id is required' })
      const tenant = await sql`
        SELECT booking_slug FROM branches WHERE id = ${branchId}::uuid AND tenant_id = ${tenantId}::uuid LIMIT 1
      `
      // Derive active payment provider from actual credentials, not the stale column
      const providerRow = await sql`
        SELECT provider FROM tenant_payment_providers
        WHERE tenant_id = ${tenantId} AND enabled = true
          AND publishable_key IS NOT NULL AND secret_key IS NOT NULL
        ORDER BY CASE provider WHEN 'stripe' THEN 0 ELSE 1 END
        LIMIT 1
      `.catch(() => [])
      return cors(200, {
        slug:            tenant[0]?.booking_slug || '',
        paymentProvider: providerRow[0]?.provider || 'none',
      })
    }

    // "Removed from inventory" on orders (db/85): the setting, and the lines still
    // removed but not fully delivered — what switching it off would return to stock.
    if (action === 'getEarlyRemoval') {
      const cfg = await sql`SELECT (ui_config ->> 'inventoryEarlyRemoval') = 'true' AS on FROM tenants WHERE id = ${tenantId}::uuid`
      const affected = await sql`
        SELECT o.id AS order_id, o.order_no, order_ref(o.branch_id, o.order_no) AS order_ref, c.name AS customer, p.name AS product,
               (oi.qty - GREATEST(oi.delivered_qty, 0)) AS qty
        FROM order_items oi
        JOIN orders o    ON o.id = oi.order_id
        JOIN customers c ON c.id = o.customer_id
        JOIN products p  ON p.id = oi.product_id
        WHERE o.tenant_id = ${tenantId}::uuid
          AND oi.stock_removed
          AND oi.qty > GREATEST(oi.delivered_qty, 0)
        ORDER BY o.order_no, p.name
      `
      return cors(200, { enabled: cfg[0]?.on === true, affected })
    }

    if (action === 'getUiConfig') {
      const rows = await sql`SELECT ui_config FROM tenants WHERE id = ${tenantId} LIMIT 1`
      if (rows.length === 0) return cors(404, { error: 'Tenant not found' })
      return cors(200, { uiConfig: rows[0].ui_config || {} })
    }

    if (action === 'getShippingSettings') {
      await sql`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS default_shipping_method TEXT NOT NULL DEFAULT 'per_item'`.catch(() => {})
      const tenantRow = await sql`SELECT default_shipping_method FROM tenants WHERE id = ${tenantId}::uuid LIMIT 1`
      const customers = await sql`
        SELECT id, name, customer_type, shipping_cost
        FROM customers
        WHERE tenant_id = ${tenantId}::uuid
        ORDER BY name ASC
      `
      return cors(200, {
        defaultShippingMethod: tenantRow[0]?.default_shipping_method || 'per_item',
        customers,
      })
    }

    if (action === 'getCustomerSettings') {
      await sql`
        CREATE TABLE IF NOT EXISTS tenant_hidden_customers (
          tenant_id   UUID NOT NULL,
          customer_id UUID NOT NULL,
          PRIMARY KEY (tenant_id, customer_id)
        )
      `.catch(() => {})
      const customers = await sql`
        SELECT
          c.id,
          c.name,
          (thc.customer_id IS NOT NULL) AS hidden
        FROM customers c
        LEFT JOIN tenant_hidden_customers thc
          ON thc.customer_id = c.id AND thc.tenant_id = ${tenantId}::uuid
        WHERE c.tenant_id = ${tenantId}::uuid
        ORDER BY c.name ASC
      `
      return cors(200, { customers })
    }

    if (action === 'getPartnerSettings') {
      await sql`
        CREATE TABLE IF NOT EXISTS tenant_hidden_partners (
          tenant_id  UUID NOT NULL,
          partner_id UUID NOT NULL,
          PRIMARY KEY (tenant_id, partner_id)
        )
      `.catch(() => {})
      const partners = await sql`
        SELECT
          p.id,
          p.name,
          (thp.partner_id IS NOT NULL) AS hidden
        FROM partners p
        LEFT JOIN tenant_hidden_partners thp
          ON thp.partner_id = p.id AND thp.tenant_id = ${tenantId}::uuid
        WHERE p.tenant_id = ${tenantId}::uuid
        ORDER BY p.name ASC
      `
      return cors(200, { partners })
    }

    if (action === 'getProductSettings') {
      await sql`
        CREATE TABLE IF NOT EXISTS tenant_hidden_products (
          tenant_id  UUID NOT NULL,
          product_id UUID NOT NULL,
          PRIMARY KEY (tenant_id, product_id)
        )
      `.catch(() => {})
      const products = await sql`
        SELECT
          p.id,
          p.name,
          p.category,
          (thp.product_id IS NOT NULL) AS hidden
        FROM products p
        LEFT JOIN tenant_hidden_products thp
          ON thp.product_id = p.id AND thp.tenant_id = ${tenantId}::uuid
        WHERE p.tenant_id = ${tenantId}::uuid
        ORDER BY p.category, p.name ASC
      `
      return cors(200, { products })
    }

    if (action === 'getCustomerRecordCounts') {
      const customerId = new URL(event.rawUrl || `http://x${event.path}`).searchParams.get('customer_id')
      if (!customerId) return cors(400, { error: 'customer_id required' })
      const [[orders], [payments], [bookings]] = await Promise.all([
        sql`SELECT COUNT(*)::int AS n FROM orders   WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid`,
        sql`SELECT COUNT(*)::int AS n FROM payments WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid`,
        sql`SELECT COUNT(*)::int AS n FROM bookings WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid`,
      ])
      return cors(200, { orders: orders.n, payments: payments.n, bookings: bookings.n })
    }

    if (action === 'getCustomerSorting' || action === 'getPartnerSorting') {
      const isPartner = action === 'getPartnerSorting'
      await ensureSortingSchema(sql)
      const [settings] = await sql`
        SELECT default_customer_sort, default_partner_sort, customer_sort_use_custom, partner_sort_use_custom
          FROM tenants WHERE id = ${tenantId}::uuid`
      // Deleted rows fall out naturally (live tables); hidden rows are kept but flagged,
      // so an existing position survives the record being unhidden later.
      const rows = isPartner
        ? await sql`
            SELECT p.id, p.name, ts.sort_order, (thp.partner_id IS NOT NULL) AS hidden
              FROM partners p
              LEFT JOIN tenant_partner_sort   ts  ON ts.partner_id  = p.id AND ts.tenant_id  = ${tenantId}::uuid
              LEFT JOIN tenant_hidden_partners thp ON thp.partner_id = p.id AND thp.tenant_id = ${tenantId}::uuid
             WHERE p.tenant_id = ${tenantId}::uuid
             ORDER BY COALESCE(ts.sort_order, 2147483647) ASC, p.name ASC`
        : await sql`
            SELECT c.id, c.name, ts.sort_order, (thc.customer_id IS NOT NULL) AS hidden
              FROM customers c
              LEFT JOIN tenant_customer_sort    ts  ON ts.customer_id  = c.id AND ts.tenant_id  = ${tenantId}::uuid
              LEFT JOIN tenant_hidden_customers thc ON thc.customer_id = c.id AND thc.tenant_id = ${tenantId}::uuid
             WHERE c.tenant_id = ${tenantId}::uuid
               -- A branch admin sees only their branches' customers (same rule as the
               -- Customers page); partners are shared, so all of them show.
               AND ${customerVisibleIn(sql, branchAdminOf, 'c')}
             ORDER BY COALESCE(ts.sort_order, 2147483647) ASC, c.name ASC`
      // ?branch_id=: that branch's own defaults too (null = same as the whole
      // business). The custom order itself (rows) is the account's either way.
      let branch = null
      if (params.get('branch_id')) {
        const [b] = await sql`
          SELECT default_customer_sort, default_partner_sort, customer_sort_use_custom, partner_sort_use_custom
            FROM branches WHERE id = ${params.get('branch_id')}::uuid AND tenant_id = ${tenantId}::uuid`
        if (!b) return cors(404, { error: 'Branch not found' })
        const sort = isPartner ? b.default_partner_sort : b.default_customer_sort
        if (sort) branch = { defaultSort: sort, useCustom: isPartner ? b.partner_sort_use_custom : b.customer_sort_use_custom }
      }
      return cors(200, {
        rows,
        defaultSort: isPartner ? settings.default_partner_sort : settings.default_customer_sort,
        useCustom:   isPartner ? settings.partner_sort_use_custom : settings.customer_sort_use_custom,
        branch,
      })
    }

    if (action === 'getPartnerRecordCounts') {
      const partnerId = new URL(event.rawUrl || `http://x${event.path}`).searchParams.get('partner_id')
      if (!partnerId) return cors(400, { error: 'partner_id required' })
      // order_partners has no tenant_id of its own — scope it through orders.
      const [[orders], [payments], [customers], [debtPayments]] = await Promise.all([
        sql`SELECT COUNT(*)::int AS n FROM order_partners op
              JOIN orders o ON o.id = op.order_id
             WHERE op.partner_id = ${partnerId}::uuid AND o.tenant_id = ${tenantId}::uuid`,
        sql`SELECT COUNT(*)::int AS n FROM partner_payments WHERE partner_id = ${partnerId}::uuid AND tenant_id = ${tenantId}::uuid`,
        sql`SELECT COUNT(*)::int AS n FROM customers       WHERE partner_id = ${partnerId}::uuid AND tenant_id = ${tenantId}::uuid`,
        sql`SELECT COUNT(*)::int AS n FROM partner_to_partner_debt_payments
             WHERE (from_partner_id = ${partnerId}::uuid OR to_partner_id = ${partnerId}::uuid)
               AND tenant_id = ${tenantId}::uuid`,
      ])
      return cors(200, { orders: orders.n, payments: payments.n, customers: customers.n, debtPayments: debtPayments.n })
    }

    if (action === 'getCashReporters') {
      await sql`ALTER TABLE tenant_memberships ADD COLUMN IF NOT EXISTS can_report_cash BOOLEAN NOT NULL DEFAULT TRUE`.catch(() => {})
      const users = await sql`
        SELECT u.id, u.name, tm.can_report_cash, tm.can_edit_cash, tm.can_view_earlier_cash,
               (tm.role IN ('tenant_admin', 'super_admin')) AS is_admin
        FROM users u
        JOIN tenant_memberships tm ON tm.user_id = u.id
        WHERE tm.tenant_id = ${tenantId}::uuid
          AND u.active IS NOT FALSE  -- deactivated users are not listed
        ORDER BY u.name
      `
      return cors(200, { users })
    }

    // ── Time Approval exclusions ──────────────────────────────────────────
    // Users who can reach Time Approval: admins, users with no feature list
    // (meaning all tenant features), or users granted the feature explicitly.
    if (action === 'getTimeApprovalUsers') {
      const users = await sql`
        SELECT u.id, u.name, u.email
        FROM users u
        JOIN tenant_memberships tm ON tm.user_id = u.id
        WHERE tm.tenant_id = ${tenantId}::uuid
          AND u.active IS NOT FALSE  -- deactivated users are not listed
          AND (
            tm.role IN ('tenant_admin', 'super_admin')
            OR tm.features IS NULL
            OR tm.features @> '["time-approval"]'::jsonb
          )
        ORDER BY u.name
      `
      return cors(200, { users })
    }

    // Every employee, flagged with whether this approver is blocked from them.
    if (action === 'getTimeApprovalExclusions') {
      const userId = params.get('user_id')
      if (!userId) return cors(400, { error: 'user_id is required' })
      const employees = await sql`
        SELECT e.id, e.name, e.employee_code, e.job_title, e.active,
               (x.employee_id IS NOT NULL) AS excluded
          FROM employees e
          LEFT JOIN time_approval_exclusions x
                 ON x.employee_id = e.id
                AND x.tenant_id   = ${tenantId}::uuid
                AND x.user_id     = ${userId}::uuid
         WHERE e.tenant_id = ${tenantId}::uuid
         ORDER BY e.name ASC
      `
      return cors(200, { employees })
    }

    // Session security. The absolute ceiling (the token's own 12h lifetime) is
    // deliberately not here: it is the backstop for a stolen token, not a
    // per-tenant comfort setting.
    if (action === 'getSecuritySettings') {
      await ensureSecuritySchema(sql)
      const rows = await sql`
        SELECT COALESCE(idle_logout_minutes, 90) AS idle_logout_minutes
        FROM tenants
        WHERE id = ${tenantId}::uuid
        LIMIT 1
      `
      return cors(200, { idleLogoutMinutes: Number(rows[0]?.idle_logout_minutes) || 90 })
    }

    // Which break buttons the external time-entry page offers employees.
    if (action === 'getTimeApprovalSort') {
      const rows = await sql`
        SELECT time_approval_sort AS sort, time_approval_sort_desc AS desc
        FROM tenants WHERE id = ${tenantId}::uuid LIMIT 1
      `.catch(() => [])
      // ?branch_id=: that branch's own default too (null = same as the whole business).
      let branch = null
      if (params.get('branch_id')) {
        const [b] = await sql`
          SELECT time_approval_sort AS sort, time_approval_sort_desc AS desc
            FROM branches WHERE id = ${params.get('branch_id')}::uuid AND tenant_id = ${tenantId}::uuid`
        if (!b) return cors(404, { error: 'Branch not found' })
        if (b.sort) branch = { sort: b.sort, desc: b.desc === true }
      }
      return cors(200, { sort: rows[0]?.sort || 'name', desc: rows[0]?.desc === true, branch })
    }

    // breaks: the whole business's options. With ?branch_id=, also that branch's
    // override (null = same as the whole business).
    if (action === 'getBreakSettings') {
      await ensureBreakSchema(sql)
      const rows = await sql`
        SELECT break_flexible_enabled, break_fixed_minutes
        FROM tenants
        WHERE id = ${tenantId}::uuid
        LIMIT 1
      `
      const breaks = normalizeBreakConfig(rows[0] || {})
      const branchId = params.get('branch_id')
      if (!branchId) return cors(200, { breaks })
      const b = await sql`
        SELECT break_flexible_enabled, break_fixed_minutes
          FROM branches
         WHERE id = ${branchId}::uuid AND tenant_id = ${tenantId}::uuid
      `
      if (b.length === 0) return cors(404, { error: 'Branch not found' })
      const own = b[0].break_flexible_enabled == null ? null : normalizeBreakConfig(b[0])
      return cors(200, { breaks, branch: own })
    }

    // Each type's values with how many products use them.
    if (action === 'getProductLists') {
      const rows = await sql`
        SELECT pc.category_type AS type, pc.name,
               (SELECT count(*)::int FROM products p
                 WHERE p.tenant_id::text = pc.tenant_id
                   AND CASE pc.category_type
                         WHEN 'category'    THEN p.product_category
                         WHEN 'subcategory' THEN p.product_subcategory
                         WHEN 'variant'     THEN p.variant
                         WHEN 'variant_2'   THEN p.variant_2
                       END = pc.name) AS products
          FROM product_categories pc
         WHERE pc.tenant_id = ${tenantId}::text  -- text in this table, unlike products
           AND pc.category_type IN ('category', 'subcategory', 'variant', 'variant_2')
         ORDER BY pc.category_type, lower(pc.name)
      `
      return cors(200, { values: rows })
    }

    // ── Branches (branch model step 3) ────────────────────────────────────
    // The account's branches, which settings each overrides, and the list of
    // settings a branch may override (utils/branch-settings.mjs).
    if (action === 'getBranches') {
      const all = await sql`
        SELECT * FROM branches WHERE tenant_id = ${tenantId}::uuid ORDER BY created_at, name
      `.catch(() => [])
      // A branch admin sees only the branches they administer.
      const rows = branchAdminOf ? all.filter(r => branchAdminOf.includes(String(r.id))) : all
      return cors(200, {
        branchAdmin: !!branchAdminOf,
        // Whether the account has several branches, even when a branch admin sees one:
        // then their branch has its own values and every read and save names it.
        several: all.length > 1,
        branches: rows.map(r => ({
          id: r.id, name: r.name, overrides: overriddenSettings(r),
          theme: r.theme_skin ? { skin: r.theme_skin, mode: r.theme_mode } : null,
          timezone: r.default_timezone || null,
          orderPrefix: r.order_prefix || null,
          color: r.stripe_color || null,
          employeeSuffix: r.employee_code_suffix || null,
        })),
        overridable: BRANCH_SETTING_KEYS,
      })
    }

    // Every user of the account with the branches they are limited to. No rows =
    // every branch; account admins always span every branch.
    if (action === 'getBranchAccess') {
      // features: the person's own features in that branch (db/111), null = their
      // account features.
      const list = withFeatures => sql`
        SELECT u.id, u.name, (tm.role IN ('tenant_admin', 'super_admin')) AS is_admin,
               COALESCE(json_agg(json_build_object('branch_id', ub.branch_id, 'role', ub.role,
                                                   'features', ${withFeatures ? sql`ub.features` : sql`NULL::jsonb`}))
                          FILTER (WHERE ub.branch_id IS NOT NULL), '[]') AS branches
          FROM users u
          JOIN tenant_memberships tm ON tm.user_id = u.id
          LEFT JOIN user_branches ub ON ub.tenant_id = tm.tenant_id AND ub.user_id = u.id
         WHERE tm.tenant_id = ${tenantId}::uuid
           AND u.active IS NOT FALSE  -- deactivated users are not listed; their rows stay
         GROUP BY u.id, u.name, tm.role
         ORDER BY u.name
      `
      const users = await list(true).catch(() => list(false))
      return cors(200, { users })
    }

    if (action === 'getOrderPageConfig') {
      await sql`CREATE TABLE IF NOT EXISTS order_page_config (
        tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
        slug TEXT UNIQUE, is_active BOOLEAN NOT NULL DEFAULT false,
        password_hash TEXT, session_minutes INTEGER,
        geo_countries TEXT[], geo_states TEXT[],
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`.catch(() => {})
      await Promise.all([
        sql`ALTER TABLE order_page_config ADD COLUMN IF NOT EXISTS cap_qty_at_available BOOLEAN NOT NULL DEFAULT true`.catch(() => {}),
        sql`ALTER TABLE order_page_config ADD COLUMN IF NOT EXISTS show_available BOOLEAN NOT NULL DEFAULT true`.catch(() => {}),
        sql`ALTER TABLE order_page_config ADD COLUMN IF NOT EXISTS show_price BOOLEAN NOT NULL DEFAULT true`.catch(() => {}),
        sql`ALTER TABLE order_page_config ADD COLUMN IF NOT EXISTS show_image BOOLEAN NOT NULL DEFAULT true`.catch(() => {}),
        sql`ALTER TABLE order_page_config ADD COLUMN IF NOT EXISTS show_label_text BOOLEAN NOT NULL DEFAULT true`.catch(() => {}),
        sql`ALTER TABLE order_page_config ADD COLUMN IF NOT EXISTS show_label_badge BOOLEAN NOT NULL DEFAULT true`.catch(() => {}),
        sql`ALTER TABLE order_page_config ADD COLUMN IF NOT EXISTS available_wording TEXT NOT NULL DEFAULT 'available'`.catch(() => {}),
      ])
      // One order page per branch (db/99).
      const branchId = await resolvePageBranch(sql, tenantId, params.get('branch_id'))
      if (!branchId) return cors(400, { error: 'branch_id is required' })
      const rows = await sql`
        SELECT slug, is_active, password_hash IS NOT NULL AS has_password, session_minutes, geo_countries, geo_states,
          cap_qty_at_available, show_available, show_price, show_image, show_label_text, show_label_badge, available_wording
        FROM order_page_config WHERE tenant_id = ${tenantId}::uuid AND branch_id = ${branchId}::uuid LIMIT 1`
      const tenantRow = await sql`SELECT name FROM tenants WHERE id = ${tenantId}::uuid LIMIT 1`
      const suggestedSlug = (tenantRow[0]?.name || '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
      if (!rows.length) return cors(200, { config: { slug: suggestedSlug, is_active: false, has_password: false, session_minutes: 60, geo_countries: [], geo_states: [], cap_qty_at_available: true, show_available: true, show_price: true, show_image: true, show_label_text: true, show_label_badge: true, available_wording: 'available' } })
      return cors(200, { config: rows[0] })
    }

    if (action === 'getOrderPageProducts') {
      await sql`CREATE TABLE IF NOT EXISTS order_page_products (
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        display_price NUMERIC(12,2), display_qty INTEGER,
        is_visible BOOLEAN NOT NULL DEFAULT true,
        label_text TEXT, label_image_data TEXT, sort_order INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (tenant_id, product_id)
      )`.catch(() => {})
      await Promise.all([
        sql`ALTER TABLE order_page_products ADD COLUMN IF NOT EXISTS label_text_style TEXT NOT NULL DEFAULT 'plain'`.catch(() => {}),
        sql`ALTER TABLE order_page_products ADD COLUMN IF NOT EXISTS label_text_color TEXT NOT NULL DEFAULT 'orange'`.catch(() => {}),
      ])
      const branchId = await resolvePageBranch(sql, tenantId, params.get('branch_id'))
      if (!branchId) return cors(400, { error: 'branch_id is required' })
      const products = await sql`
        WITH
        wd AS (
          SELECT product_id,
            SUM(CASE WHEN supplier_manual_delivered = 'P' THEN qty ELSE 0 END)        AS finished_from_p,
            SUM(CASE WHEN supplier_manual_delivered = 'D' THEN (-1 * qty) ELSE 0 END) AS outbound_qty
          FROM warehouse_deliveries WHERE tenant_id = ${tenantId}::uuid GROUP BY product_id
        ),
        lp AS (
          SELECT product_id, SUM(qty_produced) AS produced_qty
          FROM labor_production WHERE tenant_id = ${tenantId}::uuid GROUP BY product_id
        )
        SELECT p.id, p.name, p.price_amount::float8 AS product_price,
          (p.image_data IS NOT NULL AND p.image_data != '') AS has_image,
          EXTRACT(EPOCH FROM p.image_updated_at)::bigint AS image_version,
          op.display_price::float8, op.display_qty, op.is_visible, op.label_text, op.label_image_data, op.sort_order,
          COALESCE(op.label_text_style, 'plain') AS label_text_style,
          COALESCE(op.label_text_color, 'orange') AS label_text_color,
          CASE WHEN wd.product_id IS NOT NULL OR lp.product_id IS NOT NULL
            THEN GREATEST(0, COALESCE(wd.finished_from_p,0) + COALESCE(lp.produced_qty,0) - COALESCE(wd.outbound_qty,0))
            ELSE NULL
          END AS inventory_qty
        FROM products p
        LEFT JOIN order_page_products op
          ON op.product_id = p.id AND op.tenant_id = p.tenant_id AND op.branch_id = ${branchId}::uuid
        LEFT JOIN wd ON wd.product_id = p.id
        LEFT JOIN lp ON lp.product_id = p.id
        WHERE p.tenant_id = ${tenantId}::uuid AND p.category = 'product' AND p.price_amount IS NOT NULL
        ORDER BY COALESCE(op.sort_order, 999) ASC, p.name ASC
      `
      return cors(200, { products })
    }

    return cors(400, { error: 'Invalid action' })
  } catch (e) {
    console.error('handleGet error:', e)
    return cors(500, { error: String(e?.message || e) })
  }
}

async function handlePost(event) {
  try {
    const { neon } = await import('@neondatabase/serverless')
    const { DATABASE_URL } = process.env
    if (!DATABASE_URL) return cors(500, { error: 'DATABASE_URL missing' })

    const sql = neon(DATABASE_URL)

    // Get userId and tenantId from JWT token
    const authInfo = getUserAndTenantFromToken(event)
    if (!authInfo) return cors(403, { error: 'Authentication required' })

    const { userId, tenantId } = authInfo

    // Check if user is super_admin OR tenant_admin for this tenant. A SuperAdmin
    // impersonating a user of the account gets exactly that user's Admin (actingAs).
    const { isSuperAdmin, isTenantAdmin, actingUserId } = await actingAs(sql, event, userId, tenantId)

    // Not an account admin: a branch admin may still use their branch's settings (below).
    const branchAdminOf = (!isSuperAdmin && !isTenantAdmin)
      ? await loadAdminBranchIds(sql, { tenantId, userId: actingUserId })
      : null
    if (branchAdminOf && branchAdminOf.length === 0) {
      return cors(403, { error: 'Tenant admin access required' })
    }

    const rawBody = event.isBase64Encoded
      ? Buffer.from(event.body || '', 'base64').toString('utf-8')
      : event.body
    const body = JSON.parse(rawBody || '{}')
    const { action } = body

    // With one branch there is one set of values, the account's: a branch value is
    // saved as the account's instead (Andreas, 2026-12-15).
    const single = BRANCH_VALUE_SAVES.has(action) && !(await hasSeveralBranches(sql, tenantId))
    if (single) { delete body.branch_id; delete body.inherit }

    // A branch admin: only their own branch's settings, never the account's custom
    // order list (positions), which is shared by every branch.
    if (branchAdminOf) {
      if (!BRANCH_ADMIN_ACTIONS.POST.has(action)) return cors(403, { error: 'Tenant admin access required' })
      if (!single && !branchAdminOf.includes(body.branch_id)) return cors(403, { error: 'Only your own branch' })
      delete body.positions
    }

    // Update user's features
    if (action === 'updateUserFeatures') {
      const { userId: targetUserId, features } = body

      if (!targetUserId) {
        return cors(400, { error: 'userId is required' })
      }

      if (!Array.isArray(features)) {
        return cors(400, { error: 'features must be an array' })
      }

      // Verify target user is in this tenant
      const membership = await sql`
        SELECT user_id
        FROM tenant_memberships
        WHERE user_id = ${targetUserId}
          AND tenant_id = ${tenantId}
        LIMIT 1
      `

      if (membership.length === 0) {
        return cors(404, { error: 'User not found in this tenant' })
      }

      const { modules } = body

      // Update user's features and modules in tenant_memberships
      // A page taken away for the whole account goes from every branch of theirs
      // too (Andreas, 2026-12-27): a branch's own pages never exceed the person's
      // account pages. Branches without their own list follow the account anyway.
      // Adding a page here does not add it to branches with their own list.
      const keep = features.map(String)
      await sql.transaction([
        sql`
          UPDATE tenant_memberships
          SET features = ${JSON.stringify(features)}::jsonb,
              modules = ${modules ? JSON.stringify(modules) : null}::jsonb
          WHERE user_id = ${targetUserId}
            AND tenant_id = ${tenantId}
        `,
        sql`
          UPDATE user_branches ub
             SET features = (SELECT COALESCE(jsonb_agg(f), '[]'::jsonb)
                               FROM jsonb_array_elements_text(ub.features) f
                              WHERE f = ANY(${keep}::text[]))
           WHERE ub.tenant_id = ${tenantId}::uuid AND ub.user_id = ${targetUserId}::uuid
             AND jsonb_typeof(ub.features) = 'array'
        `,
      ])

      return cors(200, { success: true })
    }

    // Create new user in tenant
    if (action === 'createUser') {
      const { email, password, name, role, features, branches } = body

      // Only for accounts a SuperAdmin has switched it on for (SuperAdmin → Special →
      // "Activate New User"; tenants.ui_config.special.createUserEnabled).
      if (!isSuperAdmin) {
        const cfg = await sql`SELECT ui_config FROM tenants WHERE id = ${tenantId}::uuid`
        if (cfg[0]?.ui_config?.special?.createUserEnabled !== true) {
          return cors(403, { error: 'Creating users is not activated for this account' })
        }
      }

      if (!email || typeof email !== 'string' || !email.trim()) {
        return cors(400, { error: 'Email is required' })
      }
      if (!password || typeof password !== 'string' || password.length < 8) {
        return cors(400, { error: 'Password must be at least 8 characters' })
      }
      if (!['tenant_admin', 'tenant_user'].includes(role)) {
        return cors(400, { error: 'Invalid role' })
      }

      const normalizedEmail = email.trim().toLowerCase()

      // Check if email already exists in users table
      const existingUser = await sql`
        SELECT id FROM users WHERE email = ${normalizedEmail}
      `
      if (existingUser.length > 0) {
        return cors(400, { error: 'Email already exists' })
      }

      // Check if email already exists in app_users table
      const existingAppUser = await sql`
        SELECT id FROM app_users WHERE email = ${normalizedEmail}
      `
      if (existingAppUser.length > 0) {
        return cors(400, { error: 'Email already exists in app_users' })
      }

      // Get tenant's available features to validate
      const tenant = await sql`
        SELECT features
        FROM tenants
        WHERE id = ${tenantId}
        LIMIT 1
      `

      const tenantFeatures = tenant[0]?.features || []
      // Account Admin follows the role (utils/user-features.mjs): stored for an
      // admin, never for a regular user.
      const validFeatures = (Array.isArray(features)
        ? features.filter(f => tenantFeatures.includes(f))
        : tenantFeatures
      ).filter(f => f !== 'tenant-admin')
      if (role === 'tenant_admin' && tenantFeatures.includes('tenant-admin')) validFeatures.push('tenant-admin')
      // Branches a regular user is limited to (none = every branch); only this
      // account's branches. Account admins always span every branch.
      const branchIds = role === 'tenant_user' && Array.isArray(branches) ? [...new Set(branches.map(String))] : []
      if (branchIds.length) {
        const own = await sql`SELECT id::text AS id FROM branches WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${branchIds}::uuid[])`
        if (own.length !== branchIds.length) return cors(400, { error: 'Unknown branch' })
      }

      // Hash password
      const bcrypt = await import('bcryptjs')
      const hashedPassword = await bcrypt.default.hash(password, 10)

      // Determine access_level based on role
      const accessLevel = 'admin'

      // Create user in users table
      const userResult = await sql`
        INSERT INTO users (
          email, 
          password_hash, 
          name, 
          role, 
          access_level,
          active, 
          tenant_id
        )
        VALUES (
          ${normalizedEmail}, 
          ${hashedPassword}, 
          ${name || null}, 
          ${role},
          ${accessLevel},
          true, 
          ${tenantId}
        )
        RETURNING id, email, name
      `
      const newUserId = userResult[0].id

      // Create user in app_users table
      await sql`
        INSERT INTO app_users (id, email, is_disabled)
        VALUES (${newUserId}, ${normalizedEmail}, false)
      `

      // Create tenant membership with features
      await sql`
        INSERT INTO tenant_memberships (user_id, tenant_id, role, features)
        VALUES (${newUserId}, ${tenantId}, ${role}, ${JSON.stringify(validFeatures)}::jsonb)
      `
      for (const bid of branchIds) {
        await sql`
          INSERT INTO user_branches (tenant_id, user_id, branch_id, role)
          VALUES (${tenantId}::uuid, ${newUserId}::uuid, ${bid}::uuid, 'member')
        `
      }

      return cors(201, { user: userResult[0] })
    }

    // Add this BEFORE the final "return cors(400, { error: 'Invalid action' })" line

if (action === 'toggleUserStatus') {
  const { userId: targetUserId, isActive } = body

  if (!targetUserId) {
    return cors(400, { error: 'userId is required' })
  }

  // Verify target user is in this tenant
  const membership = await sql`
    SELECT user_id
    FROM tenant_memberships
    WHERE user_id = ${targetUserId}
      AND tenant_id = ${tenantId}
    LIMIT 1
  `

  if (membership.length === 0) {
    return cors(404, { error: 'User not found in this tenant' })
  }

  const isActiveBoolean = Boolean(isActive)

  // Update all three columns for complete coverage
  await sql`
    UPDATE users
    SET active = ${isActiveBoolean},
        disabled = ${!isActiveBoolean}
    WHERE id = ${targetUserId}
  `

  await sql`
    UPDATE app_users
    SET is_disabled = ${!isActiveBoolean}
    WHERE id = ${targetUserId}
  `

  return cors(200, { success: true, isActive: isActiveBoolean })
}

    if (action === 'updateBookingConfig') {
      const { slug, paymentProvider } = body

      // Sanitize slug: lowercase alphanumeric + hyphens, no leading/trailing hyphens, max 60 chars
      const cleanSlug = (slug || '')
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60)

      // The booking link belongs to a branch (db/101).
      const branchId = await resolvePageBranch(sql, tenantId, body.branch_id)
      if (!branchId) return cors(400, { error: 'branch_id is required' })

      // Check uniqueness (skip if empty — null is always allowed), across every
      // branch of every account
      if (cleanSlug) {
        const existing = await sql`
          SELECT id FROM branches WHERE booking_slug = ${cleanSlug} AND id != ${branchId}::uuid LIMIT 1
        `
        if (existing.length) {
          return cors(400, { error: 'That booking URL is already taken. Please choose another.' })
        }
      }

      const validProviders = ['none', 'stripe', 'amp']
      const provider = validProviders.includes(paymentProvider) ? paymentProvider : 'none'

      // The link is the branch's; the payment provider stays the account's
      // (one set of payment credentials for the business, decided 2026-12-15).
      await sql`
        UPDATE branches SET booking_slug = ${cleanSlug || null}
         WHERE id = ${branchId}::uuid AND tenant_id = ${tenantId}::uuid
      `
      await sql`
        UPDATE tenants SET booking_payment_provider = ${provider} WHERE id = ${tenantId}
      `

      return cors(200, { ok: true, slug: cleanSlug, paymentProvider: provider })
    }

    if (action === 'updateInvoiceConfig') {
      const { invoiceConfig } = body
      if (!invoiceConfig || typeof invoiceConfig !== 'object' || Array.isArray(invoiceConfig)) {
        return cors(400, { error: 'invoiceConfig must be an object' })
      }
      await sql`
        UPDATE tenants
        SET invoice_config = ${JSON.stringify(invoiceConfig)}::jsonb
        WHERE id = ${tenantId}
      `
      return cors(200, { success: true })
    }

    if (action === 'updateUserGeo') {
      const { userId: targetUserId, language, currency, timezone } = body
      if (!targetUserId) return cors(400, { error: 'userId is required' })

      // Verify user belongs to this tenant
      const membership = await sql`
        SELECT user_id FROM tenant_memberships
        WHERE user_id = ${targetUserId} AND tenant_id = ${tenantId}
        LIMIT 1
      `
      if (membership.length === 0) return cors(404, { error: 'User not found in this tenant' })

      const languageToLocale = { en: 'en-US', sv: 'sv-SE', es: 'es-ES' }
      const locale = language != null ? (languageToLocale[language] || 'en-US') : null

      await sql`
        UPDATE users
        SET preferred_language = ${language ?? null},
            preferred_locale   = ${locale},
            preferred_currency = ${currency ?? null},
            preferred_timezone = ${timezone ?? null}
        WHERE id = ${targetUserId}
      `
      return cors(200, { success: true })
    }

    if (action === 'updateUiConfig') {
      const { uiConfig } = body
      if (typeof uiConfig !== 'object' || uiConfig === null) return cors(400, { error: 'uiConfig must be an object' })
      await sql`UPDATE tenants SET ui_config = ${JSON.stringify(uiConfig)}::jsonb WHERE id = ${tenantId}`
      return cors(200, { success: true })
    }

    if (action === 'saveDefaultShippingMethod') {
      const { method } = body
      if (!['per_item', 'per_order'].includes(method)) return cors(400, { error: 'Invalid method' })
      await sql`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS default_shipping_method TEXT NOT NULL DEFAULT 'per_item'`.catch(() => {})
      await sql`UPDATE tenants SET default_shipping_method = ${method} WHERE id = ${tenantId}::uuid`
      return cors(200, { success: true })
    }

    if (action === 'setBulkShippingCost') {
      const { shippingCost, target, customerIds, applyToHistory, effectiveDate } = body
      const sc = shippingCost === null || shippingCost === undefined ? null : Number(shippingCost)
      if (shippingCost != null && !Number.isFinite(sc)) return cors(400, { error: 'shippingCost must be a number' })

      // Resolve which customers to target
      let targetIds = []
      if (target === 'all') {
        const rows = await sql`SELECT id FROM customers WHERE tenant_id = ${tenantId}::uuid`
        targetIds = rows.map(r => r.id)
      } else if (target === 'direct') {
        const rows = await sql`SELECT id FROM customers WHERE tenant_id = ${tenantId}::uuid AND customer_type IN ('Direct', 'BLV')`
        targetIds = rows.map(r => r.id)
      } else if (target === 'partner') {
        const rows = await sql`SELECT id FROM customers WHERE tenant_id = ${tenantId}::uuid AND customer_type = 'Partner'`
        targetIds = rows.map(r => r.id)
      } else if (target === 'custom') {
        targetIds = Array.isArray(customerIds) ? customerIds : []
      }

      if (targetIds.length === 0) return cors(400, { error: 'No customers matched the selected target' })

      // effective_from is TIMESTAMPTZ, and after_shipping_cost_history_change reads it
      // back with AT TIME ZONE <tenant tz> (db/53). Writing a bare 'YYYY-MM-DD' stored
      // midnight UTC, which the trigger then read as the previous day for any tenant
      // west of UTC. Anchor the write the same way product.mjs already does.
      const [tz] = await sql`SELECT COALESCE(default_timezone, 'UTC') AS tz FROM tenants WHERE id = ${tenantId}::uuid`
      const tenantTz = tz?.tz || 'UTC'

      // Determine whether to update customers.shipping_cost immediately
      let shouldUpdateNow = false
      if (applyToHistory) {
        shouldUpdateNow = true
      } else if (effectiveDate) {
        // Compare against today in the tenant's timezone, not UTC.
        const todayTz = new Date().toLocaleDateString('en-CA', { timeZone: tenantTz })
        shouldUpdateNow = effectiveDate <= todayTz
      } else {
        shouldUpdateNow = true // next order = effective now
      }

      for (const customerId of targetIds) {
        if (shouldUpdateNow) {
          await sql`UPDATE customers SET shipping_cost = ${sc} WHERE tenant_id = ${tenantId}::uuid AND id = ${customerId}::uuid`
        }
        if (applyToHistory) {
          await sql`DELETE FROM shipping_cost_history WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${customerId}::uuid`
          await sql`INSERT INTO shipping_cost_history (tenant_id, customer_id, shipping_cost, effective_from) VALUES (${tenantId}::uuid, ${customerId}::uuid, ${sc}, (('1970-01-01'::date)::timestamp AT TIME ZONE ${tenantTz}))`
        } else if (effectiveDate) {
          await sql`INSERT INTO shipping_cost_history (tenant_id, customer_id, shipping_cost, effective_from) VALUES (${tenantId}::uuid, ${customerId}::uuid, ${sc}, ((${effectiveDate}::date)::timestamp AT TIME ZONE ${tenantTz}))`
        } else {
          await sql`INSERT INTO shipping_cost_history (tenant_id, customer_id, shipping_cost, effective_from) VALUES (${tenantId}::uuid, ${customerId}::uuid, ${sc}, NOW())`
        }
      }

      return cors(200, { success: true, updated: targetIds.length })
    }

    if (action === 'setTimeApprovalExclusions') {
      const { user_id, employeeIds } = body
      if (!user_id) return cors(400, { error: 'user_id is required' })
      if (!Array.isArray(employeeIds)) return cors(400, { error: 'employeeIds must be an array' })
      // Replace this approver's whole set, so unticking is as meaningful as ticking.
      await sql`
        DELETE FROM time_approval_exclusions
        WHERE tenant_id = ${tenantId}::uuid AND user_id = ${user_id}::uuid
      `
      for (const employeeId of employeeIds) {
        await sql`
          INSERT INTO time_approval_exclusions (tenant_id, user_id, employee_id)
          VALUES (${tenantId}::uuid, ${user_id}::uuid, ${employeeId}::uuid)
          ON CONFLICT DO NOTHING
        `
      }
      return cors(200, { success: true, excluded: employeeIds.length })
    }

    if (action === 'saveSecuritySettings') {
      const minutes = Number(body.idleLogoutMinutes)
      // Same range the database constraint enforces, checked here so a bad value
      // comes back as a message rather than a constraint violation.
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > 720) {
        return cors(400, { error: 'idleLogoutMinutes must be a whole number between 5 and 720' })
      }
      await ensureSecuritySchema(sql)
      await sql`
        UPDATE tenants SET idle_logout_minutes = ${minutes} WHERE id = ${tenantId}::uuid
      `
      // Takes effect for each user at their next login or token verify, which is
      // when the client is handed its config.
      return cors(200, { ok: true, idleLogoutMinutes: minutes })
    }

    if (action === 'saveTimeApprovalSort') {
      const { sort, desc, branch_id, inherit } = body
      // A branch back to "same as the whole business".
      if (branch_id && inherit === true) {
        const rows = await sql`
          UPDATE branches SET time_approval_sort = NULL, time_approval_sort_desc = NULL
           WHERE id = ${branch_id}::uuid AND tenant_id = ${tenantId}::uuid RETURNING id`
        if (rows.length === 0) return cors(404, { error: 'Branch not found' })
        return cors(200, { ok: true, inherit: true })
      }
      if (!['name', 'code', 'salary', 'role', 'recent'].includes(sort)) {
        return cors(400, { error: 'sort must be one of name, code, salary, role, recent' })
      }
      if (typeof desc !== 'boolean') return cors(400, { error: 'desc must be boolean' })
      if (branch_id) {
        const rows = await sql`
          UPDATE branches SET time_approval_sort = ${sort}, time_approval_sort_desc = ${desc}
           WHERE id = ${branch_id}::uuid AND tenant_id = ${tenantId}::uuid RETURNING id`
        if (rows.length === 0) return cors(404, { error: 'Branch not found' })
        return cors(200, { ok: true, sort, desc })
      }
      await sql`
        UPDATE tenants
        SET time_approval_sort = ${sort}, time_approval_sort_desc = ${desc}
        WHERE id = ${tenantId}::uuid
      `
      return cors(200, { ok: true, sort, desc })
    }

    if (action === 'renameBranch') {
      const name = String(body.name ?? '').trim()
      if (!body.branch_id) return cors(400, { error: 'branch_id is required' })
      if (!name || name.length > 100) return cors(400, { error: 'name must be 1-100 characters' })
      try {
        const rows = await sql`
          UPDATE branches SET name = ${name}
           WHERE id = ${body.branch_id}::uuid AND tenant_id = ${tenantId}::uuid
          RETURNING id, name
        `
        if (rows.length === 0) return cors(404, { error: 'Branch not found' })
        return cors(200, { ok: true, branch: rows[0] })
      } catch (e) {
        if (e?.code === '23505') return cors(409, { error: 'BRANCH_NAME_TAKEN' })
        throw e
      }
    }

    // Rename a category/subcategory/variant value: the list entry and every product
    // holding it, in one transaction.
    if (action === 'renameProductListValue') {
      const { type, from, to } = body
      const col = PRODUCT_LIST_COLUMNS[type]
      const name = String(to ?? '').trim()
      if (!col) return cors(400, { error: 'invalid type' })
      if (!from || !name) return cors(400, { error: 'from and to are required' })
      if (name === from) return cors(200, { ok: true, products: 0 })
      const [clash] = await sql`
        SELECT 1 FROM product_categories
         WHERE tenant_id = ${tenantId}::text AND category_type = ${type} AND name = ${name}`
      if (clash) return cors(409, { error: 'NAME_TAKEN' })
      const [, updated] = await sql.transaction([
        sql`UPDATE product_categories SET name = ${name}
             WHERE tenant_id = ${tenantId}::text AND category_type = ${type} AND name = ${from}`,
        sql.query(`UPDATE products SET ${col} = $1 WHERE tenant_id = $2::uuid AND ${col} = $3 RETURNING id`,
          [name, tenantId, from]),
      ])
      return cors(200, { ok: true, products: updated.length })
    }

    // Delete a value from the list. Refused while any product uses it: move those
    // products to another value first.
    if (action === 'deleteProductListValue') {
      const { type, name } = body
      const col = PRODUCT_LIST_COLUMNS[type]
      if (!col || !name) return cors(400, { error: 'type and name are required' })
      const [{ n }] = await sql.query(
        `SELECT count(*)::int AS n FROM products WHERE tenant_id = $1::uuid AND ${col} = $2`, [tenantId, name])
      if (n > 0) return cors(409, { error: 'IN_USE', products: n })
      await sql`
        DELETE FROM product_categories
         WHERE tenant_id = ${tenantId}::text AND category_type = ${type} AND name = ${name}`
      return cors(200, { ok: true })
    }

    // A branch's own theme, or null = same as the whole business. Account admins
    // and SuperAdmins (Andreas, 2026-12-22); branch admins are refused above.
    if (action === 'setBranchTheme') {
      if (!isSuperAdmin && !isTenantAdmin) return cors(403, { error: 'Account admin access required' })
      if (!body.branch_id) return cors(400, { error: 'branch_id is required' })
      const theme = body.theme ?? null
      if (theme !== null && !validTheme(theme.skin, theme.mode)) {
        return cors(400, { error: 'invalid skin or mode' })
      }
      const rows = await sql`
        UPDATE branches
           SET theme_skin = ${theme?.skin ?? null}, theme_mode = ${theme?.mode ?? null}
         WHERE id = ${body.branch_id}::uuid AND tenant_id = ${tenantId}::uuid
        RETURNING id
      `
      if (rows.length === 0) return cors(404, { error: 'Branch not found' })
      return cors(200, { ok: true })
    }

    // A branch's own colour for its records' stripes, one of the theme colours
    // (BRANCH_COLORS), or null = its theme's (db/121). Account admins and SuperAdmins.
    if (action === 'setBranchColor') {
      if (!isSuperAdmin && !isTenantAdmin) return cors(403, { error: 'Account admin access required' })
      if (!body.branch_id) return cors(400, { error: 'branch_id is required' })
      const color = body.color == null || body.color === '' ? null : String(body.color).toLowerCase()
      if (color !== null && !BRANCH_COLORS.includes(color)) return cors(400, { error: 'invalid colour' })
      const rows = await sql`
        UPDATE branches SET stripe_color = ${color}
         WHERE id = ${body.branch_id}::uuid AND tenant_id = ${tenantId}::uuid
        RETURNING id
      `
      if (rows.length === 0) return cors(404, { error: 'Branch not found' })
      return cors(200, { ok: true })
    }

    // A branch's own timezone, or null = same as the whole business. Account admins
    // and SuperAdmins (Andreas, 2026-12-22). Read through tz_for() (db/96).
    if (action === 'setBranchTimezone') {
      if (!isSuperAdmin && !isTenantAdmin) return cors(403, { error: 'Account admin access required' })
      if (!body.branch_id) return cors(400, { error: 'branch_id is required' })
      const tz = body.timezone ?? null
      if (tz !== null && !validTimezone(tz)) return cors(400, { error: 'invalid timezone' })
      const rows = await sql`
        UPDATE branches SET default_timezone = ${tz}
         WHERE id = ${body.branch_id}::uuid AND tenant_id = ${tenantId}::uuid
        RETURNING id
      `
      if (rows.length === 0) return cors(404, { error: 'Branch not found' })
      return cors(200, { ok: true })
    }

    // A branch's order-number prefix (db/105): 1-3 capital letters or digits, unique
    // in the account, or null = plain numbers. Shown in front of every order number
    // (M12; supply orders SM3). Account admins and SuperAdmins (2026-12-22).
    // A new branch: SuperAdmin only, like deleting one. Once there are two branches every
    // branch needs an order-number prefix, so existing branches without one get
    // theirs in the same transaction (existing_prefixes: { branchId: 'M' }).
    if (action === 'createBranch') {
      if (!isSuperAdmin) return cors(403, { error: 'SuperAdmin access required' })
      const name = String(body.name ?? '').trim()
      const prefix = String(body.prefix ?? '').trim().toUpperCase()
      if (!name || name.length > 100) return cors(400, { error: 'name must be 1-100 characters' })
      if (!/^[A-Z0-9]{1,3}$/.test(prefix)) return cors(400, { error: 'PREFIX_INVALID' })
      const given = body.existing_prefixes && typeof body.existing_prefixes === 'object' ? body.existing_prefixes : {}
      const existing = await sql`
        SELECT id::text AS id, order_prefix FROM branches WHERE tenant_id = ${tenantId}::uuid`
      const updates = []
      for (const b of existing) {
        if (b.order_prefix) continue
        const p = String(given[b.id] ?? '').trim().toUpperCase()
        if (!/^[A-Z0-9]{1,3}$/.test(p)) return cors(409, { error: 'PREFIXES_REQUIRED' })
        updates.push({ id: b.id, prefix: p })
      }
      try {
        const results = await sql.transaction([
          ...updates.map(u => sql`
            UPDATE branches SET order_prefix = ${u.prefix}
             WHERE id = ${u.id}::uuid AND tenant_id = ${tenantId}::uuid`),
          sql`INSERT INTO branches (tenant_id, name, order_prefix)
              VALUES (${tenantId}::uuid, ${name}, ${prefix})
              RETURNING id::text AS id, name, order_prefix`,
        ])
        const created = results[results.length - 1][0]
        return cors(200, { ok: true, branch: { id: created.id, name: created.name, orderPrefix: created.order_prefix } })
      } catch (e) {
        if (e?.code === '23505') {
          const msg = String(e?.constraint || e?.message || '')
          return cors(409, { error: msg.includes('name') ? 'BRANCH_NAME_TAKEN' : 'PREFIX_TAKEN' })
        }
        throw e
      }
    }

    // Delete a branch: only while nothing at all is recorded on it, and never the
    // account's last branch. Every table with a branch_id column is checked, read
    // from the database itself so a table added later is not missed. Its access
    // rows and number counters go with it.
    if (action === 'deleteBranch') {
      if (!isSuperAdmin) return cors(403, { error: 'SuperAdmin access required' })
      if (!body.branch_id) return cors(400, { error: 'branch_id is required' })
      const [b] = await sql`
        SELECT id::text AS id FROM branches WHERE id = ${body.branch_id}::uuid AND tenant_id = ${tenantId}::uuid`
      if (!b) return cors(404, { error: 'Branch not found' })
      const [{ n }] = await sql`SELECT count(*)::int AS n FROM branches WHERE tenant_id = ${tenantId}::uuid`
      if (n <= 1) return cors(409, { error: 'LAST_BRANCH' })
      const tables = await sql`
        SELECT c.table_schema, c.table_name
          FROM information_schema.columns c
          JOIN information_schema.tables t
            ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
         WHERE c.column_name = 'branch_id' AND c.table_schema IN ('public', 'pos')
           AND c.table_name NOT IN ('user_branches', 'branch_order_counters')`
      const IDENT = /^[a-z_][a-z0-9_]*$/
      const used = []
      for (const t of tables) {
        if (!IDENT.test(t.table_schema) || !IDENT.test(t.table_name)) continue
        const [r] = await sql`
          SELECT EXISTS (SELECT 1 FROM ${sql.unsafe(`"${t.table_schema}"."${t.table_name}"`)}
                          WHERE branch_id = ${b.id}::uuid) AS used`
        if (r.used) used.push(t.table_name)
      }
      if (used.length) return cors(409, { error: 'BRANCH_HAS_RECORDS', tables: used })
      // check_only: the Delete button asks first, so the admin gets the right question.
      if (body.check_only === true) return cors(200, { ok: true, deletable: true })
      await sql.transaction([
        sql`DELETE FROM user_branches WHERE tenant_id = ${tenantId}::uuid AND branch_id = ${b.id}::uuid`,
        sql`DELETE FROM branch_order_counters WHERE branch_id = ${b.id}::uuid`,
        sql`DELETE FROM branches WHERE id = ${b.id}::uuid AND tenant_id = ${tenantId}::uuid`,
      ])
      return cors(200, { ok: true })
    }

    if (action === 'setBranchOrderPrefix') {
      if (!isSuperAdmin && !isTenantAdmin) return cors(403, { error: 'Account admin access required' })
      if (!body.branch_id) return cors(400, { error: 'branch_id is required' })
      const raw = String(body.prefix ?? '').trim().toUpperCase()
      const prefix = raw || null
      if (prefix !== null && !/^[A-Z0-9]{1,3}$/.test(prefix)) return cors(400, { error: 'PREFIX_INVALID' })
      try {
        const rows = await sql`
          UPDATE branches SET order_prefix = ${prefix}
           WHERE id = ${body.branch_id}::uuid AND tenant_id = ${tenantId}::uuid
          RETURNING id, order_prefix
        `
        if (rows.length === 0) return cors(404, { error: 'Branch not found' })
        return cors(200, { ok: true, orderPrefix: rows[0].order_prefix })
      } catch (e) {
        if (e?.code === '23505') return cors(409, { error: 'PREFIX_TAKEN' })
        throw e
      }
    }

    // A branch's ending for new employee codes (db/122): 1-5 letters or digits, or
    // empty = none. Existing codes never change. Account admins and SuperAdmins.
    if (action === 'setBranchEmployeeSuffix') {
      if (!isSuperAdmin && !isTenantAdmin) return cors(403, { error: 'Account admin access required' })
      if (!body.branch_id) return cors(400, { error: 'branch_id is required' })
      const suffix = String(body.suffix ?? '').trim().toUpperCase() || null
      if (suffix !== null && !/^[A-Z0-9]{1,5}$/.test(suffix)) return cors(400, { error: 'SUFFIX_INVALID' })
      const rows = await sql`
        UPDATE branches SET employee_code_suffix = ${suffix}
         WHERE id = ${body.branch_id}::uuid AND tenant_id = ${tenantId}::uuid
        RETURNING id, employee_code_suffix
      `
      if (rows.length === 0) return cors(404, { error: 'Branch not found' })
      return cors(200, { ok: true, employeeSuffix: rows[0].employee_code_suffix })
    }

    // Replace one user's branch access. [] = every branch again.
    if (action === 'setUserBranches') {
      const { user_id, branches } = body
      if (!user_id) return cors(400, { error: 'user_id is required' })
      if (!Array.isArray(branches)) return cors(400, { error: 'branches must be an array' })
      const clean = []
      for (const b of branches) {
        // Only 'member': the branch admin role is not given any more (Andreas,
        // 2026-12-22; db/120). The code that reads role 'admin' is left in place,
        // dormant, so it can be offered again by allowing 'admin' here and in the
        // Branches tab.
        if (!b?.branch_id || b.role !== 'member') {
          return cors(400, { error: "each branch needs branch_id and role 'member'" })
        }
        clean.push({ branch_id: String(b.branch_id), role: b.role })
      }
      const member = await sql`
        SELECT 1 FROM tenant_memberships
         WHERE tenant_id = ${tenantId}::uuid AND user_id = ${user_id}::uuid LIMIT 1
      `
      if (member.length === 0) return cors(404, { error: 'User is not in this account' })
      // One transaction, so a failed insert (another account's branch: refused by
      // the (tenant_id, branch_id) reference) leaves the old access in place.
      // Branches kept keep their own features (db/111): only the role is updated.
      const keep = clean.map(b => b.branch_id)
      await sql.transaction([
        sql`DELETE FROM user_branches WHERE tenant_id = ${tenantId}::uuid AND user_id = ${user_id}::uuid
              AND NOT (branch_id = ANY(${keep}::uuid[]))`,
        ...clean.map(b => sql`
          INSERT INTO user_branches (tenant_id, user_id, branch_id, role)
          VALUES (${tenantId}::uuid, ${user_id}::uuid, ${b.branch_id}::uuid, ${b.role})
          ON CONFLICT (tenant_id, user_id, branch_id) DO UPDATE SET role = EXCLUDED.role
        `),
      ])
      return cors(200, { ok: true, branches: clean })
    }

    // One person's own features in one of their branches (db/111). features null =
    // the same as their account features again. Only for a branch they work in.
    if (action === 'setUserBranchFeatures') {
      const { user_id, branch_id, features } = body
      if (!user_id || !branch_id) return cors(400, { error: 'user_id and branch_id are required' })
      if (features !== null && !Array.isArray(features)) return cors(400, { error: 'features must be an array or null' })
      const [t] = await sql`SELECT features FROM tenants WHERE id = ${tenantId}::uuid`
      const accountList = Array.isArray(t?.features) ? t.features : []
      // Never Account Admin (it follows the role), never a page the account lacks,
      // and never more than the person's own account pages (a branch narrows them).
      const [m] = await sql`SELECT features FROM tenant_memberships WHERE tenant_id = ${tenantId}::uuid AND user_id = ${user_id}::uuid`
      const personList = Array.isArray(m?.features) ? m.features : null
      const clean = features === null ? null
        : [...new Set(features.map(String))].filter(f => accountList.includes(f) && f !== 'tenant-admin'
            && (personList === null || personList.includes(f)))
      const rows = await sql`
        UPDATE user_branches SET features = ${clean === null ? null : JSON.stringify(clean)}::jsonb
         WHERE tenant_id = ${tenantId}::uuid AND user_id = ${user_id}::uuid AND branch_id = ${branch_id}::uuid
        RETURNING branch_id
      `
      if (rows.length === 0) return cors(404, { error: 'This person does not work in that branch' })
      return cors(200, { ok: true, features: clean })
    }

    if (action === 'saveBreakSettings') {
      // With branch_id: that branch's override. inherit: true clears it, so the
      // branch follows the whole business again.
      if (body.branch_id && body.inherit === true) {
        const rows = await sql`
          UPDATE branches SET break_flexible_enabled = NULL, break_fixed_minutes = NULL
           WHERE id = ${body.branch_id}::uuid AND tenant_id = ${tenantId}::uuid
          RETURNING id
        `
        if (rows.length === 0) return cors(404, { error: 'Branch not found' })
        return cors(200, { ok: true, branch: null })
      }

      const { flexible, fixed } = body
      if (typeof flexible !== 'boolean') return cors(400, { error: 'flexible must be boolean' })
      if (!Array.isArray(fixed)) return cors(400, { error: 'fixed must be an array of minutes' })

      // Same normalizer the employee page and the break endpoint read through, so
      // what is stored is what those two will accept — no third opinion on which
      // durations are valid. Anything out of range is dropped rather than saved.
      const clean = normalizeBreakConfig({ flexible, fixed })
      if (clean.fixed.length !== new Set(fixed).size) {
        return cors(400, { error: 'fixed must contain whole minutes between 1 and 720' })
      }

      if (body.branch_id) {
        const rows = await sql`
          UPDATE branches
             SET break_flexible_enabled = ${clean.flexible},
                 break_fixed_minutes    = ${clean.fixed}::integer[]
           WHERE id = ${body.branch_id}::uuid AND tenant_id = ${tenantId}::uuid
          RETURNING id
        `
        if (rows.length === 0) return cors(404, { error: 'Branch not found' })
        return cors(200, { ok: true, branch: clean })
      }

      await ensureBreakSchema(sql)
      await sql`
        UPDATE tenants
        SET break_flexible_enabled = ${clean.flexible},
            break_fixed_minutes    = ${clean.fixed}::integer[]
        WHERE id = ${tenantId}::uuid
      `
      // Employees already on a flexible break can always end it, whatever this
      // says — see the note in time-entry-breaks.mjs.
      return cors(200, { ok: true, breaks: clean })
    }

    if (action === 'setHiddenCustomers') {
      const { hiddenCustomerIds } = body
      if (!Array.isArray(hiddenCustomerIds)) return cors(400, { error: 'hiddenCustomerIds must be an array' })
      await sql`CREATE TABLE IF NOT EXISTS tenant_hidden_customers (tenant_id UUID NOT NULL, customer_id UUID NOT NULL, PRIMARY KEY (tenant_id, customer_id))`.catch(() => {})
      await sql`DELETE FROM tenant_hidden_customers WHERE tenant_id = ${tenantId}::uuid`
      if (hiddenCustomerIds.length > 0) {
        for (const customerId of hiddenCustomerIds) {
          await sql`INSERT INTO tenant_hidden_customers (tenant_id, customer_id) VALUES (${tenantId}::uuid, ${customerId}::uuid) ON CONFLICT DO NOTHING`
        }
      }
      return cors(200, { success: true })
    }

    if (action === 'toggleHideCustomer') {
      const { customerId, hide } = body
      if (!customerId) return cors(400, { error: 'customerId required' })
      // Verify customer belongs to this tenant
      const owns = await sql`SELECT id FROM customers WHERE id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid LIMIT 1`
      if (!owns.length) return cors(404, { error: 'Customer not found' })
      await sql`CREATE TABLE IF NOT EXISTS tenant_hidden_customers (tenant_id UUID NOT NULL, customer_id UUID NOT NULL, PRIMARY KEY (tenant_id, customer_id))`.catch(() => {})
      if (hide) {
        await sql`INSERT INTO tenant_hidden_customers (tenant_id, customer_id) VALUES (${tenantId}::uuid, ${customerId}::uuid) ON CONFLICT DO NOTHING`
      } else {
        await sql`DELETE FROM tenant_hidden_customers WHERE tenant_id = ${tenantId}::uuid AND customer_id = ${customerId}::uuid`
      }
      return cors(200, { success: true })
    }

    if (action === 'deleteCustomer') {
      const { customerId } = body
      if (!customerId) return cors(400, { error: 'customerId required' })
      // Verify customer belongs to this tenant
      const owns = await sql`SELECT id FROM customers WHERE id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid LIMIT 1`
      if (!owns.length) return cors(404, { error: 'Customer not found' })
      // A customer with purchase orders, work logs or projects (their own history) is
      // not deleted: checked before anything is removed, so a refusal leaves it whole.
      const [dep] = await sql`
        SELECT (SELECT count(*) FROM purchase_orders WHERE customer_id = ${customerId}::uuid)::int AS pos,
               (SELECT count(*) FROM work_logs       WHERE customer_id = ${customerId}::uuid)::int AS work_logs,
               (SELECT count(*) FROM projects        WHERE customer_id = ${customerId}::uuid)::int AS projects`
      if (dep.pos + dep.work_logs + dep.projects > 0) return cors(409, { error: 'CUSTOMER_HAS_RECORDS', ...dep })
      // Cascade in order — FK constraints on orders/payments are RESTRICT so must delete those first.
      // Nullable booking FK fields are set to NULL to avoid cascading into complex booking trees.
      // Delete booking dependents first (all RESTRICT), then bookings themselves
      // orders.booking_id and payments.booking_id are SET NULL so they handle themselves
      await sql`DELETE FROM booking_participants  WHERE booking_id IN (SELECT id FROM bookings WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid)`
      await sql`DELETE FROM payment_transactions  WHERE booking_id IN (SELECT id FROM bookings WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid)`
      await sql`DELETE FROM payment_obligations   WHERE booking_id IN (SELECT id FROM bookings WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid)`
      await sql`DELETE FROM message_jobs          WHERE booking_id IN (SELECT id FROM bookings WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid)`
      await sql`DELETE FROM bookings              WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid`
      await sql`DELETE FROM booking_customer_links  WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid`
      await sql`DELETE FROM tenant_hidden_customers WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid`
      // No FK on the sort tables, so stale rows would otherwise linger.
      await sql`DELETE FROM tenant_customer_sort WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid`.catch(() => {})
      await sql`DELETE FROM user_list_sort WHERE list_name = 'customers' AND item_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid`.catch(() => {})
      await sql`DELETE FROM payments WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid`
      await sql`DELETE FROM orders   WHERE customer_id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid`
      // Deleting the customer row cascades to: customer_links, customer_messages, shipping_cost_history
      await sql`DELETE FROM customers WHERE id = ${customerId}::uuid AND tenant_id = ${tenantId}::uuid`
      return cors(200, { success: true })
    }

    if (action === 'saveCustomerSorting' || action === 'savePartnerSorting') {
      const isPartner = action === 'savePartnerSorting'
      const { defaultSort, useCustom, positions, branch_id, inherit } = body
      await ensureSortingSchema(sql)

      // With branch_id the defaults go on that branch (inherit: back to the whole
      // business's); the custom order below stays the account's.
      if (branch_id) {
        const keep = inherit === true
        if (!keep && !['name', 'owed'].includes(defaultSort)) return cors(400, { error: 'Invalid defaultSort' })
        const ds = keep ? null : defaultSort
        const uc = keep ? null : useCustom === true
        const rows = isPartner
          ? await sql`UPDATE branches SET default_partner_sort = ${ds}, partner_sort_use_custom = ${uc}
                       WHERE id = ${branch_id}::uuid AND tenant_id = ${tenantId}::uuid RETURNING id`
          : await sql`UPDATE branches SET default_customer_sort = ${ds}, customer_sort_use_custom = ${uc}
                       WHERE id = ${branch_id}::uuid AND tenant_id = ${tenantId}::uuid RETURNING id`
        if (rows.length === 0) return cors(404, { error: 'Branch not found' })
      } else if (!['name', 'owed'].includes(defaultSort)) {
        return cors(400, { error: 'Invalid defaultSort' })
      } else if (isPartner) {
        await sql`UPDATE tenants SET default_partner_sort = ${defaultSort}, partner_sort_use_custom = ${useCustom === true} WHERE id = ${tenantId}::uuid`
      } else {
        await sql`UPDATE tenants SET default_customer_sort = ${defaultSort}, customer_sort_use_custom = ${useCustom === true} WHERE id = ${tenantId}::uuid`
      }

      // `positions` is the COMPLETE set of positioned rows ({ [id]: number }), so it is
      // replaced wholesale — anything omitted becomes unpositioned and falls back to the
      // base sort. Only positioned rows are written, so this stays small regardless of
      // how many customers/partners the tenant has.
      if (positions && typeof positions === 'object') {
        const wanted = new Map()
        for (const [id, raw] of Object.entries(positions)) {
          const pos = raw === null || raw === undefined || raw === '' ? null : Number(raw)
          if (pos !== null && Number.isFinite(pos) && pos >= 1) wanted.set(id, Math.trunc(pos))
        }
        const owned = isPartner
          ? await sql`SELECT id::text AS id FROM partners  WHERE tenant_id = ${tenantId}::uuid`
          : await sql`SELECT id::text AS id FROM customers WHERE tenant_id = ${tenantId}::uuid`
        const ownedIds = new Set(owned.map(r => r.id))

        if (isPartner) {
          await sql`DELETE FROM tenant_partner_sort WHERE tenant_id = ${tenantId}::uuid`
          for (const [id, pos] of wanted) {
            if (!ownedIds.has(id)) continue
            await sql`INSERT INTO tenant_partner_sort (tenant_id, branch_id, partner_id, sort_order)
                      VALUES (${tenantId}::uuid, ${await firstBranchId(sql, tenantId)}::uuid, ${id}::uuid, ${pos})
                      ON CONFLICT (tenant_id, partner_id) DO UPDATE SET sort_order = EXCLUDED.sort_order`
          }
        } else {
          await sql`DELETE FROM tenant_customer_sort WHERE tenant_id = ${tenantId}::uuid`
          for (const [id, pos] of wanted) {
            if (!ownedIds.has(id)) continue
            await sql`INSERT INTO tenant_customer_sort (tenant_id, customer_id, sort_order)
                      VALUES (${tenantId}::uuid, ${id}::uuid, ${pos})
                      ON CONFLICT (tenant_id, customer_id) DO UPDATE SET sort_order = EXCLUDED.sort_order`
          }
        }
      }
      return cors(200, { success: true })
    }

    if (action === 'toggleHidePartner') {
      const { partnerId, hide } = body
      if (!partnerId) return cors(400, { error: 'partnerId required' })
      const owns = await sql`SELECT id FROM partners WHERE id = ${partnerId}::uuid AND tenant_id = ${tenantId}::uuid LIMIT 1`
      if (!owns.length) return cors(404, { error: 'Partner not found' })
      await sql`CREATE TABLE IF NOT EXISTS tenant_hidden_partners (tenant_id UUID NOT NULL, partner_id UUID NOT NULL, PRIMARY KEY (tenant_id, partner_id))`.catch(() => {})
      if (hide) {
        await sql`INSERT INTO tenant_hidden_partners (tenant_id, branch_id, partner_id) VALUES (${tenantId}::uuid, ${await firstBranchId(sql, tenantId)}::uuid, ${partnerId}::uuid) ON CONFLICT DO NOTHING`
      } else {
        await sql`DELETE FROM tenant_hidden_partners WHERE tenant_id = ${tenantId}::uuid AND partner_id = ${partnerId}::uuid`
      }
      return cors(200, { success: true })
    }

    if (action === 'deletePartner') {
      const { partnerId } = body
      if (!partnerId) return cors(400, { error: 'partnerId required' })
      const owns = await sql`SELECT id FROM partners WHERE id = ${partnerId}::uuid AND tenant_id = ${tenantId}::uuid LIMIT 1`
      if (!owns.length) return cors(404, { error: 'Partner not found' })
      // order_partners feeds revenue_profit_surplus and v_customer_product_monthly, so
      // dropping these rows would silently rewrite historical revenue and profit for every
      // month the partner took part in. Hiding is the way to retire an active partner;
      // deleting is only for partners with no financial history.
      const [shares] = await sql`
        SELECT COUNT(*)::int AS n FROM order_partners op
          JOIN orders o ON o.id = op.order_id
         WHERE op.partner_id = ${partnerId}::uuid AND o.tenant_id = ${tenantId}::uuid`
      if (shares.n > 0) return cors(409, { error: 'PARTNER_HAS_ORDER_SHARES', orders: shares.n })
      // customers.partner_id is a RESTRICT FK. The app no longer writes this column, but
      // legacy rows still carry it, so keep refusing rather than detaching them.
      const [linked] = await sql`SELECT COUNT(*)::int AS n FROM customers WHERE partner_id = ${partnerId}::uuid AND tenant_id = ${tenantId}::uuid`
      if (linked.n > 0) return cors(409, { error: 'PARTNER_HAS_CUSTOMERS', customers: linked.n })
      // partner_payments and return_partner_adjustments cascade on the partner row.
      // order_partners and partner_to_partner_debt_payments are RESTRICT, so clear them first.
      await sql`DELETE FROM partner_to_partner_debt_payments WHERE (from_partner_id = ${partnerId}::uuid OR to_partner_id = ${partnerId}::uuid) AND tenant_id = ${tenantId}::uuid`
      await sql`DELETE FROM order_partners WHERE partner_id = ${partnerId}::uuid AND order_id IN (SELECT id FROM orders WHERE tenant_id = ${tenantId}::uuid)`
      await sql`DELETE FROM tenant_hidden_partners WHERE partner_id = ${partnerId}::uuid AND tenant_id = ${tenantId}::uuid`
      // No FK on the sort tables, so stale rows would otherwise linger.
      await sql`DELETE FROM tenant_partner_sort WHERE partner_id = ${partnerId}::uuid AND tenant_id = ${tenantId}::uuid`.catch(() => {})
      await sql`DELETE FROM user_list_sort WHERE list_name = 'partners' AND item_id = ${partnerId}::uuid AND tenant_id = ${tenantId}::uuid`.catch(() => {})
      await sql`DELETE FROM user_list_sort WHERE list_name = ${'partner_orders:' + partnerId} AND tenant_id = ${tenantId}::uuid`.catch(() => {})
      await sql`DELETE FROM partners WHERE id = ${partnerId}::uuid AND tenant_id = ${tenantId}::uuid`
      return cors(200, { success: true })
    }

    if (action === 'toggleHideProduct') {
      const { productId, hide } = body
      if (!productId) return cors(400, { error: 'productId required' })
      const owns = await sql`SELECT id FROM products WHERE id = ${productId}::uuid AND tenant_id = ${tenantId}::uuid LIMIT 1`
      if (!owns.length) return cors(404, { error: 'Product not found' })
      await sql`
        CREATE TABLE IF NOT EXISTS tenant_hidden_products (
          tenant_id  UUID NOT NULL,
          product_id UUID NOT NULL,
          PRIMARY KEY (tenant_id, product_id)
        )
      `.catch(() => {})
      if (hide) {
        await sql`INSERT INTO tenant_hidden_products (tenant_id, product_id) VALUES (${tenantId}::uuid, ${productId}::uuid) ON CONFLICT DO NOTHING`
      } else {
        await sql`DELETE FROM tenant_hidden_products WHERE tenant_id = ${tenantId}::uuid AND product_id = ${productId}::uuid`
      }
      return cors(200, { success: true })
    }

    // Switching off clears every tick, so with the setting off there are never ticked
    // lines: their undelivered quantities return to stock and are committed again.
    if (action === 'setEarlyRemoval') {
      const enabled = body.enabled === true
      if (!enabled) {
        const ticked = await sql`
          SELECT oi.order_id::text AS order_id, array_agg(DISTINCT oi.product_id::text) AS products
          FROM order_items oi JOIN orders o ON o.id = oi.order_id
          WHERE o.tenant_id = ${tenantId}::uuid AND oi.stock_removed
          GROUP BY oi.order_id
        `
        await sql`
          UPDATE order_items oi SET stock_removed = false
          FROM orders o
          WHERE o.id = oi.order_id AND o.tenant_id = ${tenantId}::uuid AND oi.stock_removed
        `
        for (const r of ticked) await syncOrderStock(sql, r.order_id, r.products)
      }
      const rows = await sql`
        UPDATE tenants
        SET ui_config = jsonb_set(COALESCE(ui_config, '{}'::jsonb), '{inventoryEarlyRemoval}', ${JSON.stringify(enabled)}::jsonb)
        WHERE id = ${tenantId}::uuid
        RETURNING ui_config
      `
      return cors(200, { success: true, uiConfig: rows[0]?.ui_config || {} })
    }

    if (action === 'setCashReporters') {
      const { userIds, editorIds, earlierIds } = body
      if (!Array.isArray(userIds)) return cors(400, { error: 'userIds must be an array' })
      if (editorIds !== undefined && !Array.isArray(editorIds)) return cors(400, { error: 'editorIds must be an array' })
      if (earlierIds !== undefined && !Array.isArray(earlierIds)) return cors(400, { error: 'earlierIds must be an array' })
      await sql`ALTER TABLE tenant_memberships ADD COLUMN IF NOT EXISTS can_report_cash BOOLEAN NOT NULL DEFAULT TRUE`.catch(() => {})
      // Set true for listed users, false for the other ACTIVE users in this tenant.
      // Deactivated users are not on the page, so their ticks are left as they
      // were, ready if they are reactivated.
      await sql`
        UPDATE tenant_memberships
        SET can_report_cash = (user_id = ANY(${userIds}::uuid[]))
        WHERE tenant_id = ${tenantId}::uuid
            AND user_id IN (SELECT id FROM users WHERE active IS NOT FALSE)
      `
      // Who may edit and delete their own entries (db/84). Admins always may.
      if (editorIds) {
        await sql`
          UPDATE tenant_memberships
          SET can_edit_cash = (user_id = ANY(${editorIds}::uuid[]))
          WHERE tenant_id = ${tenantId}::uuid
            AND user_id IN (SELECT id FROM users WHERE active IS NOT FALSE)
        `
      }
      // Who may look back at earlier weeks of their own entries (db/90). Admins always may.
      if (earlierIds) {
        await sql`
          UPDATE tenant_memberships
          SET can_view_earlier_cash = (user_id = ANY(${earlierIds}::uuid[]))
          WHERE tenant_id = ${tenantId}::uuid
            AND user_id IN (SELECT id FROM users WHERE active IS NOT FALSE)
        `
      }
      return cors(200, { success: true })
    }

    if (action === 'saveOrderPageConfig') {
      const { slug, isActive, password, clearPassword, sessionMinutes, geoCountries, geoStates,
        capQtyAtAvailable, showAvailable, showPrice, showImage, showLabelText, showLabelBadge, availableWording } = body

      await sql`CREATE TABLE IF NOT EXISTS order_page_config (
        tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
        slug TEXT UNIQUE, is_active BOOLEAN NOT NULL DEFAULT false,
        password_hash TEXT, session_minutes INTEGER,
        geo_countries TEXT[], geo_states TEXT[],
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`.catch(() => {})

      // One order page per branch (db/99).
      const branchId = await resolvePageBranch(sql, tenantId, body.branch_id)
      if (!branchId) return cors(400, { error: 'branch_id is required' })

      const cleanSlug = (slug || '').toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '').slice(0, 60)
      if (cleanSlug) {
        // Taken by any other page, including another branch of this account.
        const existing = await sql`SELECT 1 FROM order_page_config WHERE slug = ${cleanSlug} AND branch_id != ${branchId}::uuid LIMIT 1`
        if (existing.length) return cors(400, { error: 'That URL is already taken. Please choose another.' })
      }

      // Compute password hash if a new password was provided
      const secret = process.env.ORDER_PAGE_SECRET || process.env.CUSTOMER_TOKEN_SECRET || 'fallback-secret'
      let passwordHash = undefined
      if (clearPassword) {
        passwordHash = null
      } else if (password) {
        const crypto = await import('crypto')
        passwordHash = crypto.createHmac('sha256', secret).update(`${tenantId}:${password}`).digest('hex')
      }

      const geoArr = Array.isArray(geoCountries) ? geoCountries.filter(Boolean) : []
      const stateArr = Array.isArray(geoStates) ? geoStates.filter(Boolean) : []
      const sessMins = Number.isFinite(Number(sessionMinutes)) ? Number(sessionMinutes) : 60
      const wording = ['available', 'in_stock'].includes(availableWording) ? availableWording : 'available'

      const existing = await sql`SELECT tenant_id FROM order_page_config WHERE tenant_id = ${tenantId}::uuid AND branch_id = ${branchId}::uuid LIMIT 1`
      if (!existing.length) {
        await sql`
          INSERT INTO order_page_config (tenant_id, branch_id, slug, is_active, password_hash, session_minutes, geo_countries, geo_states,
            cap_qty_at_available, show_available, show_price, show_image, show_label_text, show_label_badge, available_wording)
          VALUES (${tenantId}::uuid, ${branchId}::uuid, ${cleanSlug || null}, ${!!isActive},
            ${passwordHash !== undefined ? passwordHash : null},
            ${sessMins}, ${geoArr.length ? geoArr : null}, ${stateArr.length ? stateArr : null},
            ${capQtyAtAvailable !== false}, ${showAvailable !== false}, ${showPrice !== false},
            ${showImage !== false}, ${showLabelText !== false}, ${showLabelBadge !== false}, ${wording})
        `
      } else {
        if (passwordHash !== undefined) {
          await sql`
            UPDATE order_page_config SET slug = ${cleanSlug || null}, is_active = ${!!isActive},
              password_hash = ${passwordHash}, session_minutes = ${sessMins},
              geo_countries = ${geoArr.length ? geoArr : null}, geo_states = ${stateArr.length ? stateArr : null},
              cap_qty_at_available = ${capQtyAtAvailable !== false}, show_available = ${showAvailable !== false},
              show_price = ${showPrice !== false}, show_image = ${showImage !== false},
              show_label_text = ${showLabelText !== false}, show_label_badge = ${showLabelBadge !== false},
              available_wording = ${wording}, updated_at = now()
            WHERE tenant_id = ${tenantId}::uuid AND branch_id = ${branchId}::uuid
          `
        } else {
          await sql`
            UPDATE order_page_config SET slug = ${cleanSlug || null}, is_active = ${!!isActive},
              session_minutes = ${sessMins},
              geo_countries = ${geoArr.length ? geoArr : null}, geo_states = ${stateArr.length ? stateArr : null},
              cap_qty_at_available = ${capQtyAtAvailable !== false}, show_available = ${showAvailable !== false},
              show_price = ${showPrice !== false}, show_image = ${showImage !== false},
              show_label_text = ${showLabelText !== false}, show_label_badge = ${showLabelBadge !== false},
              available_wording = ${wording}, updated_at = now()
            WHERE tenant_id = ${tenantId}::uuid AND branch_id = ${branchId}::uuid
          `
        }
      }
      return cors(200, { ok: true, slug: cleanSlug })
    }

    if (action === 'saveOrderPageProduct') {
      const { productId, displayPrice, displayQty, isVisible, labelText, labelImageData, sortOrder,
        labelTextStyle, labelTextColor } = body
      if (!productId) return cors(400, { error: 'productId required' })
      const branchId = await resolvePageBranch(sql, tenantId, body.branch_id)
      if (!branchId) return cors(400, { error: 'branch_id is required' })

      await sql`CREATE TABLE IF NOT EXISTS order_page_products (
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        display_price NUMERIC(12,2), display_qty INTEGER,
        is_visible BOOLEAN NOT NULL DEFAULT true,
        label_text TEXT, label_image_data TEXT, sort_order INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (tenant_id, product_id)
      )`.catch(() => {})

      const price = displayPrice != null && displayPrice !== '' ? Number(displayPrice) : null
      const qty   = displayQty  != null && displayQty  !== '' ? Number(displayQty)   : null
      const textStyle = ['plain', 'badge'].includes(labelTextStyle) ? labelTextStyle : 'badge'
      const textColor = ['orange', 'green', 'grey', 'black'].includes(labelTextColor) ? labelTextColor : 'orange'

      await sql`
        INSERT INTO order_page_products (tenant_id, branch_id, product_id, display_price, display_qty, is_visible, label_text, label_image_data, sort_order, label_text_style, label_text_color)
        VALUES (${tenantId}::uuid, ${branchId}::uuid, ${productId}::uuid, ${price}, ${qty}, ${isVisible !== false},
          ${labelText || null}, ${labelImageData || null}, ${sortOrder ?? 0}, ${textStyle}, ${textColor})
        ON CONFLICT (branch_id, product_id) DO UPDATE SET
          display_price    = EXCLUDED.display_price,
          display_qty      = EXCLUDED.display_qty,
          is_visible       = EXCLUDED.is_visible,
          label_text       = EXCLUDED.label_text,
          label_image_data = EXCLUDED.label_image_data,
          sort_order       = EXCLUDED.sort_order,
          label_text_style = EXCLUDED.label_text_style,
          label_text_color = EXCLUDED.label_text_color
      `
      return cors(200, { ok: true })
    }

    if (action === 'savePinLockSettings') {
      const { pin_lock_enabled, pin_length, idle_lock_minutes } = body

      if (typeof pin_lock_enabled !== 'boolean') return cors(400, { error: 'pin_lock_enabled must be boolean' })
      if (![4, 6].includes(Number(pin_length))) return cors(400, { error: 'pin_length must be 4 or 6' })
      const idleMinutes = Number(idle_lock_minutes)
      if (!idleMinutes || idleMinutes < 5 || idleMinutes > 60) return cors(400, { error: 'idle_lock_minutes must be between 5 and 60' })

      await sql`
        UPDATE tenants
        SET pin_lock_enabled  = ${pin_lock_enabled},
            pin_length        = ${Number(pin_length)},
            idle_lock_minutes = ${idleMinutes}
        WHERE id = ${tenantId}::uuid
      `
      return cors(200, { ok: true })
    }

    return cors(400, { error: 'Invalid action' })
  } catch (e) {
    console.error('handlePost error:', e)
    return cors(500, { error: String(e?.message || e) })
  }
}

// Extract userId and tenantId from JWT token and headers
function getUserAndTenantFromToken(event) {
  try {
    const { JWT_SECRET } = process.env
    if (!JWT_SECRET) return null

    const authHeader = event.headers?.authorization || event.headers?.Authorization
    if (!authHeader) return null

    const token = authHeader.replace(/^Bearer\s+/i, '')
    if (!token) return null

    const decoded = jwt.verify(token, JWT_SECRET)

    // Get tenantId from active tenant header or from token
    const tenantId = 
      event.headers['x-active-tenant'] ||
      event.headers['X-Active-Tenant'] ||
      decoded.tenantId

    return {
      userId: decoded.userId,
      tenantId: tenantId
    }
  } catch (e) {
    console.error('Token decode error:', e)
    return null
  }
}

/**
 * Whose permissions apply. A SuperAdmin impersonating a chosen user of this account
 * (X-Active-User, verified as a member) is treated as that user, so Admin shows and
 * allows exactly what they get. Otherwise the caller's own.
 */
async function actingAs(sql, event, userId, tenantId) {
  const isSuper = await checkSuperAdmin(sql, userId)
  const asUser = event.headers?.['x-active-user'] || event.headers?.['X-Active-User']
  if (isSuper && asUser && asUser !== userId && tenantId) {
    const [m] = await sql`
      SELECT 1 FROM tenant_memberships WHERE tenant_id = ${tenantId}::uuid AND user_id = ${asUser}::uuid LIMIT 1
    `.catch(() => [])
    if (m) return { isSuperAdmin: false, isTenantAdmin: await checkTenantAdmin(sql, asUser, tenantId), actingUserId: asUser }
  }
  return { isSuperAdmin: isSuper, isTenantAdmin: await checkTenantAdmin(sql, userId, tenantId), actingUserId: userId }
}

// Check if user is super-admin by email
async function checkSuperAdmin(sql, userId) {
  try {
    const SUPER_ADMIN_EMAILS = (process.env.SUPER_ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase())
    
    if (SUPER_ADMIN_EMAILS.length === 0) {
      return false
    }

    const user = await sql`
      SELECT email FROM users WHERE id = ${userId}
    `
    
    if (user.length === 0) return false
    
    return SUPER_ADMIN_EMAILS.includes(user[0].email.toLowerCase())
  } catch (e) {
    console.error('checkSuperAdmin error:', e)
    return false
  }
}

// Check if user is tenant_admin for the specified tenant
async function checkTenantAdmin(sql, userId, tenantId) {
  try {
    const membership = await sql`
      SELECT role
      FROM tenant_memberships
      WHERE user_id = ${userId}
        AND tenant_id = ${tenantId}
      LIMIT 1
    `

    if (membership.length === 0) return false

    return membership[0].role === 'tenant_admin'
  } catch (e) {
    console.error('checkTenantAdmin error:', e)
    return false
  }
}

function cors(status, body) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-active-tenant',
    },
    body: JSON.stringify(body),
  }
}
