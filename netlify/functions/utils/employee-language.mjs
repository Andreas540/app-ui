// Language of the external employee page (time reporting). Each employee has one
// (employees.language, db/86). The tenant's default for NEW employees is
// ui_config.ui.employeeLanguage: 'tenant' (the tenant's own language) or a fixed
// language. The page has English and Spanish only, so anything else — e.g. a
// Swedish tenant on 'tenant' — resolves to English.

export const EMPLOYEE_LANGUAGES = ['en', 'es']

export function validEmployeeLanguage(v) {
  return EMPLOYEE_LANGUAGES.includes(v) ? v : null
}

/** 'tenant' | 'en' | 'es' as stored, plus the tenant's language: the language a
 *  new employee gets. */
export function resolveEmployeeLanguage(setting, tenantLanguage) {
  if (setting && setting !== 'tenant') return validEmployeeLanguage(setting) ?? 'en'
  return validEmployeeLanguage(String(tenantLanguage || '').slice(0, 2).toLowerCase()) ?? 'en'
}

/** The default language for a new employee of this tenant. */
export async function tenantEmployeeLanguage(sql, tenantId) {
  const rows = await sql`
    SELECT default_language, ui_config->'ui'->>'employeeLanguage' AS setting
    FROM tenants WHERE id = ${tenantId}::uuid LIMIT 1
  `.catch(() => [])
  return resolveEmployeeLanguage(rows[0]?.setting, rows[0]?.default_language)
}
