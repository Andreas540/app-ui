// netlify/functions/utils/project.mjs
// The project an order or work log task is marked for (db/126): one of the record's
// own customer's projects, in the same account. Anything else counts as no project.

/** The project id if it is this customer's, else null. */
export async function customerProjectId(sql, tenantId, customerId, projectId) {
  if (!projectId || !customerId) return null
  const [p] = await sql`
    SELECT id::text AS id FROM projects
     WHERE id = ${String(projectId)}::uuid AND tenant_id = ${tenantId}::uuid AND customer_id = ${customerId}::uuid`
  return p?.id ?? null
}
