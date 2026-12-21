// netlify/functions/utils/branch-move-call.mjs
// The database function that moves an entity to another branch (db/112, 114, 115),
// as an SQL fragment. Shared by branch-move.mjs and scheduled-branch-moves.mjs.
/** The move function call for an entity, as an SQL fragment. */
// fromBranch: only for a supplier (shared, so its records are moved out of one
// branch); customers and employees move from the branch they belong to.
export function moveCall(sql, entity, tenant, id, to, mode, fromDate, stock, apply, fromBranch = null) {
  if (entity === 'employee') {
    return sql`branch_move_employee(${tenant}::uuid, ${id}::uuid, ${to}::uuid, ${mode}, ${fromDate}::date, ${apply})`
  }
  if (entity === 'supplier') {
    return sql`branch_move_supplier(${tenant}::uuid, ${id}::uuid, ${fromBranch}::uuid, ${to}::uuid, ${mode}, ${fromDate}::date, ${stock}, ${apply})`
  }
  return sql`branch_move_customer(${tenant}::uuid, ${id}::uuid, ${to}::uuid, ${mode}, ${fromDate}::date, ${stock}, ${apply})`
}
