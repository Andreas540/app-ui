-- db/110_branch_stock_function.sql
-- Branch model, remaining pages batch 2 (Warehouse, Supply chain, Not delivered).
-- Stock per branch. The product_stock view adds up every branch's stock rows
-- (warehouse_deliveries, labor_production, inventory_units all carry branch_id since
-- db/92-94). product_stock_for() is the same calculation limited to some branches;
-- the view itself is not touched.
--
-- p_branches NULL = every branch = exactly the view's rows for that account.
-- Read only, no data changes. Safe to re-run.

CREATE OR REPLACE FUNCTION product_stock_for(p_tenant uuid, p_branches uuid[])
RETURNS TABLE (product_id uuid, tenant_id uuid, unit_tracking text, has_bom boolean,
               pre_prod numeric, finished numeric, ledger_qty numeric,
               sold_unit_count integer, unit_instock_count integer, on_hand numeric)
LANGUAGE sql STABLE AS $$
  WITH wd AS (
    SELECT w.product_id,
      sum(CASE WHEN w.supplier_manual_delivered = ANY (ARRAY['M'::bpchar, 'S'::bpchar]) THEN w.qty ELSE 0 END) AS pre_from_m,
      sum(CASE WHEN w.supplier_manual_delivered = 'P'::bpchar THEN w.qty ELSE 0 END) AS finished_from_p,
      sum(CASE WHEN w.supplier_manual_delivered = 'D'::bpchar THEN -w.qty ELSE 0 END) AS outbound_qty
    FROM warehouse_deliveries w
    WHERE p_branches IS NULL OR w.branch_id = ANY (p_branches)
    GROUP BY w.product_id
  ), lp AS (
    SELECT l.product_id, sum(l.qty_produced) AS produced_qty
    FROM labor_production l
    WHERE p_branches IS NULL OR l.branch_id = ANY (p_branches)
    GROUP BY l.product_id
  ), bom_active AS (
    SELECT DISTINCT b.product_id FROM product_boms b WHERE b.is_active = true
  ), u_sold_si AS (
    SELECT iu.product_id, count(*)::integer AS sold_count
    FROM inventory_units iu
    JOIN products px ON px.id = iu.product_id AND px.unit_tracking = 'serialized_intake'
    WHERE iu.listing_status = 'Sold'
      AND (p_branches IS NULL OR iu.branch_id = ANY (p_branches))
    GROUP BY iu.product_id
  ), u_instock AS (
    SELECT iu.product_id, count(*)::integer AS instock_count
    FROM inventory_units iu
    WHERE iu.listing_status = ANY (ARRAY['Inventory', 'Listed'])
      AND (p_branches IS NULL OR iu.branch_id = ANY (p_branches))
    GROUP BY iu.product_id
  ), s AS (
    SELECT p.id, p.tenant_id, p.unit_tracking, (ba.product_id IS NOT NULL) AS has_bom,
      COALESCE(wd.pre_from_m, 0) AS m, COALESCE(wd.finished_from_p, 0) AS fp,
      COALESCE(wd.outbound_qty, 0) AS d, COALESCE(lp.produced_qty, 0) AS pr,
      COALESCE(u_sold_si.sold_count, 0) AS sold, COALESCE(u_instock.instock_count, 0) AS instock
    FROM products p
    LEFT JOIN wd         ON wd.product_id = p.id
    LEFT JOIN lp         ON lp.product_id = p.id
    LEFT JOIN bom_active ba ON ba.product_id = p.id
    LEFT JOIN u_sold_si  ON u_sold_si.product_id = p.id
    LEFT JOIN u_instock  ON u_instock.product_id = p.id
    WHERE p.tenant_id = p_tenant
  )
  SELECT id, tenant_id, unit_tracking, has_bom,
    CASE WHEN has_bom THEN m ELSE m - pr END,
    fp + pr - d,
    CASE WHEN has_bom THEN m + fp + pr - d ELSE m + fp - d END,
    sold, instock,
    CASE WHEN has_bom THEN m + fp + pr - d ELSE m + fp - d END - sold
  FROM s
$$;

-- Check after running (read only). With NULL branches the function must give the
-- view's figures exactly, for every account; then each account's branches added up
-- must give the same total.
--   SELECT
--     (SELECT count(*) FROM (
--        (SELECT v.* FROM product_stock v JOIN tenants t ON t.id = v.tenant_id
--         EXCEPT ALL
--         SELECT f.* FROM tenants t, product_stock_for(t.id, NULL) f)
--        UNION ALL
--        (SELECT f.* FROM tenants t, product_stock_for(t.id, NULL) f
--         EXCEPT ALL
--         SELECT v.* FROM product_stock v JOIN tenants t ON t.id = v.tenant_id)) x) AS stock_diff,
--     (SELECT count(*) FROM (
--        SELECT t.id, sum(f.on_hand) FROM tenants t, product_stock_for(t.id, NULL) f GROUP BY t.id
--        EXCEPT
--        SELECT b.tenant_id, sum(f.on_hand) FROM branches b, product_stock_for(b.tenant_id, ARRAY[b.id]) f GROUP BY b.tenant_id
--      ) y) AS branch_sum_diff;
--   -- expect: 0, 0
