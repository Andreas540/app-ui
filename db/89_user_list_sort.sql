-- 89_user_list_sort.sql
-- Each user's own order of a list (Customers, Partners), set by dragging rows on
-- the list page while Custom sort is selected. Stored per user, so it follows them
-- to every device.
--
-- Layered on the company order (tenant_customer_sort / tenant_partner_sort, db/70,
-- set in Tenant Admin → Sorting): a user with no rows here sees the company order;
-- their first drag saves the whole list as their own order. Items not in it (e.g.
-- created later) follow after, in the tenant's base sort. "Reset" deletes the rows.
--
-- list_name: 'customers' | 'partners' (more lists can be added later).
-- Additive and safe to re-run. Run BEFORE the code goes live: the list pages read
-- this table.

CREATE TABLE IF NOT EXISTS user_list_sort (
  user_id    UUID    NOT NULL,
  tenant_id  UUID    NOT NULL,
  list_name  TEXT    NOT NULL,
  item_id    UUID    NOT NULL,
  sort_order INTEGER NOT NULL,
  PRIMARY KEY (user_id, tenant_id, list_name, item_id)
);
