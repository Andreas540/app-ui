-- db/81_production_shortages.sql
-- Shortages registered on the Production page. Additive: new table only, no
-- existing rows or objects change. Safe to re-run.
--
-- kind 'misc'     → free-text description, material_id NULL
-- kind 'material' → material_id points at a products row with category 'material'
-- status NULL means nothing is ticked yet; otherwise ordered / shipped / received.

CREATE TABLE IF NOT EXISTS production_shortages (
  id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind        text          NOT NULL CHECK (kind IN ('misc', 'material')),
  description text,
  material_id uuid          REFERENCES products(id) ON DELETE RESTRICT,
  qty         numeric(12,2),
  status      text          CHECK (status IN ('ordered', 'shipped', 'received')),
  created_by  text,
  created_at  timestamptz   NOT NULL DEFAULT now(),
  updated_at  timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT production_shortages_kind_chk CHECK (
    (kind = 'misc'     AND description IS NOT NULL AND material_id IS NULL) OR
    (kind = 'material' AND material_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS production_shortages_tenant_created_idx
  ON production_shortages (tenant_id, created_at DESC);
