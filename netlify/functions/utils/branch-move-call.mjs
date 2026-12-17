// netlify/functions/utils/branch-move-call.mjs
// The database function that moves an entity to another branch (db/112, db/114),
// as an SQL fragment. Shared by branch-move.mjs and scheduled-branch-moves.mjs.
/** The move function call for an entity, as an SQL fragment. */
export function moveCall(sql, entity, tenant, id, to, mode, fromDate, stock, apply) {
  return entity === 'employee'
    ? sql`branch_move_employee(${tenant}::uuid, ${id}::uuid, ${to}::uuid, ${mode}, ${fromDate}::date, ${apply})`
    : sql`branch_move_customer(${tenant}::uuid, ${id}::uuid, ${to}::uuid, ${mode}, ${fromDate}::date, ${stock}, ${apply})`
}
