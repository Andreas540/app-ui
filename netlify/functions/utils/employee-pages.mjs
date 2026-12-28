// Which external employee pages (outside the app, opened from the employee's
// personal link) an employee may use.
//
// Tenant default: tenants.ui_config.ui.employeePages ({ timeReporting, pendingOrders }),
// Tenant Admin → Employees → Other. Unset keys take BUILTIN: time reporting on,
// pending orders off.
//
// The tenant setting is the master switch: a page turned off there is off for every
// employee, whatever their profile says. A page turned on there becomes available
// on each employee's profile, where it starts as EMPLOYEE_START says:
//   - time reporting: ticked for every employee (untick to leave someone out)
//   - pending orders: unticked; tick it per employee to give access
//
// Per employee: employees.external_pages (db/87) holds only what differs from
// EMPLOYEE_START, e.g. { "pendingOrders": true } or { "timeReporting": false }.
// Every employee starts with '{}', so nobody loses time reporting when this ships.

// Mirrored for display in src/lib/tenantConfig.ts (getEmployeePageDefaults).

// workLog (db/125): tasks per customer, off by default and given per employee.
export const EMPLOYEE_PAGES = ['timeReporting', 'pendingOrders', 'workLog']
const BUILTIN = { timeReporting: true, pendingOrders: false, workLog: false }
// What an employee has when the tenant has the page on and nothing is stored for them.
const EMPLOYEE_START = { timeReporting: true, pendingOrders: false, workLog: false }

export function tenantPageDefaults(uiConfig) {
  const s = uiConfig?.ui?.employeePages || {}
  return Object.fromEntries(EMPLOYEE_PAGES.map(k => [k, typeof s[k] === 'boolean' ? s[k] : BUILTIN[k]]))
}

export function effectivePages(defaults, overrides) {
  const o = overrides && typeof overrides === 'object' ? overrides : {}
  return Object.fromEntries(EMPLOYEE_PAGES.map(k => [k,
    defaults[k] === true && (typeof o[k] === 'boolean' ? o[k] : EMPLOYEE_START[k])]))
}

/** What to store so the employee ends up with `wanted`. A page the tenant has
 *  turned off cannot be set per employee: its key is left as it was. Keys not in
 *  `wanted` keep their current value. */
export function overridesFor(defaults, current, wanted) {
  const out = { ...(current && typeof current === 'object' ? current : {}) }
  for (const k of EMPLOYEE_PAGES) {
    if (typeof wanted?.[k] !== 'boolean' || !defaults[k]) continue
    if (wanted[k] === EMPLOYEE_START[k]) delete out[k]
    else out[k] = wanted[k]
  }
  return out
}

export async function loadTenantPageDefaults(sql, tenantId) {
  const rows = await sql`SELECT ui_config FROM tenants WHERE id = ${tenantId}::uuid LIMIT 1`.catch(() => [])
  return tenantPageDefaults(rows[0]?.ui_config)
}

/** The pages this employee may use. If the column is missing (code deployed before
 *  db/87), today's behaviour: time reporting only. */
export async function loadEmployeePages(sql, tenantId, employeeId) {
  const rows = await sql`
    SELECT t.ui_config, e.external_pages
    FROM employees e
    JOIN tenants t ON t.id = e.tenant_id
    WHERE e.id = ${employeeId}::uuid AND e.tenant_id = ${tenantId}::uuid
    LIMIT 1
  `.catch(() => null)
  if (rows === null) return { ...BUILTIN }
  if (rows.length === 0) return Object.fromEntries(EMPLOYEE_PAGES.map(k => [k, false]))
  return effectivePages(tenantPageDefaults(rows[0].ui_config), rows[0].external_pages)
}
