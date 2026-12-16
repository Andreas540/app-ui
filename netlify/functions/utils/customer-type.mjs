// netlify/functions/utils/customer-type.mjs
// A customer's stored type is 'Partner' or the account's direct type: 'BLV' for
// the accounts that have always used it (BLV Miami, BLV JERSEY), 'Direct' for every
// other account. The label people see ("Demo", "Client", ...) is display only
// (tenantConfig labels.directLabel) and is never stored.

/** 'BLV' if the account already has BLV customers, else 'Direct'. */
export async function directTypeFor(sql, tenantId) {
  const rows = await sql`
    SELECT 1 FROM customers WHERE tenant_id = ${tenantId}::uuid AND customer_type = 'BLV' LIMIT 1`
  return rows.length > 0 ? 'BLV' : 'Direct'
}

/**
 * The type to store for what a form sent: 'Partner' stays 'Partner'; anything
 * else (Direct, BLV, a label) is the account's direct type.
 */
export async function storedCustomerType(sql, tenantId, sent) {
  if (String(sent ?? '').trim().toLowerCase() === 'partner') return 'Partner'
  return directTypeFor(sql, tenantId)
}
