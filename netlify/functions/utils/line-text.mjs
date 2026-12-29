// netlify/functions/utils/line-text.mjs
// An order line's own text (db/128: order_items.line_text), printed on the invoice
// under the product name: a billed work log task's date and description. A separate
// update, so lines without one never touch the column.

export const cleanLineText = v => (typeof v === 'string' ? v.trim().slice(0, 500) : '') || null

export async function setLineText(sql, orderItemId, text) {
  const t = cleanLineText(text)
  if (!orderItemId || !t) return
  await sql`UPDATE order_items SET line_text = ${t} WHERE id = ${orderItemId}::uuid`
}
