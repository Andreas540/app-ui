-- db/109_branch_report_functions.sql
-- Branch model, remaining pages: the report views, per branch.
--
-- The views costs_all, revenue_profit_surplus and v_customer_product_monthly have
-- no branch, and Andreas's Power BI model reads them, so they are not changed.
-- These functions are copies of their calculations (from the live definitions,
-- 2026-12-17) with one addition: only the given branches count (p_branches NULL =
-- every branch, the same rows as the view for that account).
--
-- The app reads them only while a narrower branch selection is active; with every
-- branch in view it keeps reading the views, so nothing anyone sees changes.
-- A record counts for its own branch: an order line, partner split and return
-- through its order; a cost by its own branch.
--
-- Additive: three functions. Safe to re-run.
-- KEEP IN STEP: if one of the three views changes, change its copy here too.

-- costs_all, per branch (same columns, plus branch_id)
CREATE OR REPLACE FUNCTION costs_all_for(p_tenant uuid, p_branches uuid[])
RETURNS TABLE (tenant_id uuid, branch_id uuid, recurring_id uuid, cost_date date, business_private text,
               cost_category text, cost_type text, cost text, amount numeric, source text)
LANGUAGE sql STABLE AS $fn$
  WITH params AS (SELECT CURRENT_DATE + '1 year 6 mons'::interval AS expand_until),
  rec AS (
    SELECT cr.tenant_id, cr.branch_id, cr.id AS recurring_id, gs.gs::date AS cost_date,
           cr.business_private, cr.cost_category, cr.cost_type, cr.cost, cr.amount
      FROM costs_recurring cr
     CROSS JOIN params p
     CROSS JOIN LATERAL generate_series(cr.start_date::timestamptz,
                  COALESCE(cr.end_date, p.expand_until::date)::timestamptz,
                  (cr.recur_interval || CASE cr.recur_kind WHEN 'monthly' THEN ' month'
                                                           WHEN 'weekly'  THEN ' week'
                                                           ELSE ' year' END)::interval) gs(gs)
     WHERE cr.recur_kind IN ('monthly', 'weekly', 'yearly')
       AND cr.tenant_id = p_tenant
       AND (p_branches IS NULL OR cr.branch_id = ANY(p_branches))
  )
  SELECT c.tenant_id, c.branch_id, NULL::uuid, c.cost_date, c.business_private::text,
         c.cost_category::text, c.cost_type::text, c.cost::text, c.amount::numeric, 'one-off'::text
    FROM costs c
   WHERE c.tenant_id = p_tenant AND (p_branches IS NULL OR c.branch_id = ANY(p_branches))
  UNION ALL
  SELECT rec.tenant_id, rec.branch_id, rec.recurring_id, rec.cost_date, rec.business_private::text,
         rec.cost_category::text, rec.cost_type::text, rec.cost::text, rec.amount::numeric, 'recurring'::text
    FROM rec
$fn$;

-- revenue_profit_surplus, per branch (same columns, one row per day)
CREATE OR REPLACE FUNCTION revenue_profit_surplus_for(p_tenant uuid, p_branches uuid[])
RETURNS TABLE (tenant_id uuid, order_date date, date_key integer, revenue_amount numeric, cogs_amount numeric,
               partner_amount numeric, gross_profit numeric, business_recurring numeric,
               business_non_recurring numeric, operating_profit numeric, private_recurring numeric,
               private_non_recurring numeric, surplus numeric)
LANGUAGE sql STABLE AS $fn$
  WITH ord AS (
    SELECT o.* FROM orders o
     WHERE o.tenant_id = p_tenant AND (p_branches IS NULL OR o.branch_id = ANY(p_branches))
  ),
  orders_filtered AS (
    SELECT o.tenant_id, o.order_date AS d FROM ord o
     WHERE o.order_date IS NOT NULL AND o.notes IS DISTINCT FROM 'Old tab' AND o.exclude_from_revenue IS NOT TRUE
  ),
  lines AS (
    SELECT o.tenant_id, o.order_date AS d,
           oi.qty::numeric * COALESCE(oi.unit_price, 0) AS line_revenue,
           oi.qty::numeric * (COALESCE(oi.product_cost, 0) + COALESCE(oi.shipping_cost, 0)) AS line_cogs
      FROM ord o JOIN order_items oi ON oi.order_id = o.id
     WHERE o.order_date IS NOT NULL AND o.notes IS DISTINCT FROM 'Old tab' AND o.exclude_from_revenue IS NOT TRUE
  ),
  revenue_cogs_by_day AS (
    SELECT tenant_id, d, sum(line_revenue) AS revenue_amount, sum(line_cogs) AS cogs_amount
      FROM lines GROUP BY tenant_id, d
  ),
  partners_by_day AS (
    SELECT o.tenant_id, o.order_date AS d, sum(COALESCE(op.amount, 0)) AS partner_amount
      FROM ord o JOIN order_partners op ON op.order_id = o.id
     WHERE o.order_date IS NOT NULL AND o.notes IS DISTINCT FROM 'Old tab' AND o.exclude_from_revenue IS NOT TRUE
     GROUP BY o.tenant_id, o.order_date
  ),
  returns_by_day AS (
    SELECT o.tenant_id, r.return_date AS d,
           COALESCE(sum(r.settlement_amount), 0) AS return_settlement,
           COALESCE(sum(ri.qty_returned::numeric * COALESCE(oi.product_cost, 0)), 0) AS return_cogs_recovered
      FROM returns r
      JOIN ord o ON o.id = r.order_id
      LEFT JOIN return_items ri ON ri.return_id = r.id
      LEFT JOIN order_items oi ON oi.id = ri.order_item_id
     WHERE o.notes IS DISTINCT FROM 'Old tab' AND o.exclude_from_revenue IS NOT TRUE
     GROUP BY o.tenant_id, r.return_date
  ),
  partner_reversals_by_day AS (
    SELECT o.tenant_id, r.return_date AS d, COALESCE(sum(rpa.amount_reversed), 0) AS reversal_amount
      FROM return_partner_adjustments rpa
      JOIN returns r ON r.id = rpa.return_id
      JOIN ord o ON o.id = r.order_id
     WHERE o.exclude_from_revenue IS NOT TRUE
     GROUP BY o.tenant_id, r.return_date
  ),
  costs_split_by_day AS (
    SELECT c.tenant_id, c.cost_date AS d,
           sum(c.amount) FILTER (WHERE c.cost_category = 'Business recurring cost')     AS business_recurring,
           sum(c.amount) FILTER (WHERE c.cost_category = 'Business non-recurring cost') AS business_non_recurring,
           sum(c.amount) FILTER (WHERE c.cost_category = 'Private recurring cost')      AS private_recurring,
           sum(c.amount) FILTER (WHERE c.cost_category = 'Private non-recurring cost')  AS private_non_recurring
      FROM costs_all_for(p_tenant, p_branches) c
     GROUP BY c.tenant_id, c.cost_date
  ),
  all_days AS (
    SELECT tenant_id, d FROM orders_filtered
    UNION SELECT tenant_id, d FROM costs_split_by_day
    UNION SELECT tenant_id, d FROM returns_by_day
  )
  SELECT ad.tenant_id, ad.d,
         (EXTRACT(year FROM ad.d)::integer * 10000 + EXTRACT(month FROM ad.d)::integer * 100 + EXTRACT(day FROM ad.d)::integer),
         COALESCE(r.revenue_amount, 0) - COALESCE(ret.return_settlement, 0),
         COALESCE(r.cogs_amount, 0) - COALESCE(ret.return_cogs_recovered, 0),
         COALESCE(p.partner_amount, 0) - COALESCE(pr.reversal_amount, 0),
         COALESCE(r.revenue_amount, 0) - COALESCE(ret.return_settlement, 0)
           - (COALESCE(r.cogs_amount, 0) - COALESCE(ret.return_cogs_recovered, 0))
           - (COALESCE(p.partner_amount, 0) - COALESCE(pr.reversal_amount, 0)),
         COALESCE(cs.business_recurring, 0),
         COALESCE(cs.business_non_recurring, 0),
         COALESCE(r.revenue_amount, 0) - COALESCE(ret.return_settlement, 0)
           - (COALESCE(r.cogs_amount, 0) - COALESCE(ret.return_cogs_recovered, 0))
           - (COALESCE(p.partner_amount, 0) - COALESCE(pr.reversal_amount, 0))
           - COALESCE(cs.business_recurring, 0) - COALESCE(cs.business_non_recurring, 0),
         COALESCE(cs.private_recurring, 0),
         COALESCE(cs.private_non_recurring, 0),
         COALESCE(r.revenue_amount, 0) - COALESCE(ret.return_settlement, 0)
           - (COALESCE(r.cogs_amount, 0) - COALESCE(ret.return_cogs_recovered, 0))
           - (COALESCE(p.partner_amount, 0) - COALESCE(pr.reversal_amount, 0))
           - COALESCE(cs.business_recurring, 0) - COALESCE(cs.business_non_recurring, 0)
           - COALESCE(cs.private_recurring, 0) - COALESCE(cs.private_non_recurring, 0)
    FROM all_days ad
    LEFT JOIN revenue_cogs_by_day r        ON r.tenant_id   = ad.tenant_id AND r.d   = ad.d
    LEFT JOIN partners_by_day p            ON p.tenant_id   = ad.tenant_id AND p.d   = ad.d
    LEFT JOIN returns_by_day ret           ON ret.tenant_id = ad.tenant_id AND ret.d = ad.d
    LEFT JOIN partner_reversals_by_day pr  ON pr.tenant_id  = ad.tenant_id AND pr.d  = ad.d
    LEFT JOIN costs_split_by_day cs        ON cs.tenant_id  = ad.tenant_id AND cs.d  = ad.d
$fn$;

-- v_customer_product_monthly, per branch (same columns)
CREATE OR REPLACE FUNCTION customer_product_monthly_for(p_tenant uuid, p_branches uuid[])
RETURNS TABLE (tenant_id uuid, month date, customer_id uuid, customer_name text, customer_type text,
               product_id uuid, product_name text, qty numeric, revenue numeric, cogs numeric,
               partner_amount numeric, gross_profit numeric)
LANGUAGE sql STABLE AS $fn$
  WITH partner_by_order AS (
    SELECT order_id, sum(COALESCE(amount, 0)) AS partner_amount FROM order_partners GROUP BY order_id
  ),
  order_rev AS (
    SELECT order_id, sum(qty::numeric * COALESCE(unit_price, 0)) AS order_revenue FROM order_items GROUP BY order_id
  )
  SELECT o.tenant_id,
         date_trunc('month', o.order_date::timestamptz)::date,
         c.id, c.name::text, c.customer_type::text, p.id, p.name::text,
         sum(oi.qty)::numeric,
         sum(oi.qty::numeric * COALESCE(oi.unit_price, 0)),
         sum(oi.qty::numeric * (COALESCE(oi.product_cost, 0) + COALESCE(oi.shipping_cost, 0))),
         sum(CASE WHEN COALESCE(orv.order_revenue, 0) > 0
                  THEN COALESCE(po.partner_amount, 0) * (oi.qty::numeric * COALESCE(oi.unit_price, 0)) / orv.order_revenue
                  ELSE 0 END),
         sum(oi.qty::numeric * COALESCE(oi.unit_price, 0))
           - sum(oi.qty::numeric * (COALESCE(oi.product_cost, 0) + COALESCE(oi.shipping_cost, 0)))
           - sum(CASE WHEN COALESCE(orv.order_revenue, 0) > 0
                      THEN COALESCE(po.partner_amount, 0) * (oi.qty::numeric * COALESCE(oi.unit_price, 0)) / orv.order_revenue
                      ELSE 0 END)
    FROM orders o
    JOIN customers c ON c.id = o.customer_id
    JOIN order_items oi ON oi.order_id = o.id
    JOIN products p ON p.id = oi.product_id
    LEFT JOIN partner_by_order po ON po.order_id = o.id
    LEFT JOIN order_rev orv ON orv.order_id = o.id
   WHERE o.order_date IS NOT NULL AND o.notes IS DISTINCT FROM 'Old tab' AND o.exclude_from_revenue IS NOT TRUE
     AND o.tenant_id = p_tenant AND (p_branches IS NULL OR o.branch_id = ANY(p_branches))
   GROUP BY o.tenant_id, date_trunc('month', o.order_date::timestamptz), c.id, c.name, c.customer_type, p.id, p.name
$fn$;

-- Check after running: with every branch, each function matches its view exactly
-- (0 differing rows per account).
--   SELECT
--     (SELECT count(*) FROM tenants t, LATERAL (
--        (SELECT order_date, revenue_amount, gross_profit, operating_profit, surplus
--           FROM revenue_profit_surplus WHERE tenant_id = t.id
--         EXCEPT ALL
--         SELECT order_date, revenue_amount, gross_profit, operating_profit, surplus
--           FROM revenue_profit_surplus_for(t.id, NULL))
--        UNION ALL
--        (SELECT order_date, revenue_amount, gross_profit, operating_profit, surplus
--           FROM revenue_profit_surplus_for(t.id, NULL)
--         EXCEPT ALL
--         SELECT order_date, revenue_amount, gross_profit, operating_profit, surplus
--           FROM revenue_profit_surplus WHERE tenant_id = t.id)) d) AS rps_diff,
--     (SELECT count(*) FROM tenants t, LATERAL (
--        (SELECT month, customer_id, product_id, qty, revenue, gross_profit
--           FROM v_customer_product_monthly WHERE tenant_id = t.id
--         EXCEPT ALL
--         SELECT month, customer_id, product_id, qty, revenue, gross_profit
--           FROM customer_product_monthly_for(t.id, NULL))
--        UNION ALL
--        (SELECT month, customer_id, product_id, qty, revenue, gross_profit
--           FROM customer_product_monthly_for(t.id, NULL)
--         EXCEPT ALL
--         SELECT month, customer_id, product_id, qty, revenue, gross_profit
--           FROM v_customer_product_monthly WHERE tenant_id = t.id)) d) AS cpm_diff;
--   -- expect: rps_diff 0, cpm_diff 0
