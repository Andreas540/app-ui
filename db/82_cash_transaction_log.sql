-- 82_cash_transaction_log.sql
-- Money In / Out: a change log for cash transactions, so every addition, edit and
-- deletion records who made it, when, and what the entry looked like before and
-- after. Written by cash-transactions.mjs in the same statement as the change
-- itself, so a change cannot be stored without its log row.
--
-- Additive and safe to re-run. The old code never reads or writes this table.
-- Entries made before this migration have no 'create' row, so they show no
-- "Added by"; nothing is backfilled because who made them was never stored.

CREATE TABLE IF NOT EXISTS cash_transaction_log (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- No foreign key: a deleted transaction keeps its history.
  transaction_id     UUID NOT NULL,
  action             TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  -- No foreign key either, so removing a user never blocks on or erases the log.
  -- The name is a snapshot, shown as it was at the time; 'SuperAdmin' for a SuperAdmin.
  changed_by_user_id UUID,
  changed_by_name    TEXT,
  -- Set when a SuperAdmin made the change while impersonating a tenant user:
  -- changed_by is the SuperAdmin, acting_as the user ("SuperAdmin (as Anna)").
  acting_as_user_id  UUID,
  acting_as_name     TEXT,
  changed_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- The entry as {user_id, transaction_date, transaction_type, amount, comment}.
  -- before is NULL for 'create', after is NULL for 'delete'.
  before             JSONB,
  after              JSONB
);

CREATE INDEX IF NOT EXISTS cash_transaction_log_tx_idx
  ON cash_transaction_log (tenant_id, transaction_id, changed_at);

CREATE INDEX IF NOT EXISTS cash_transaction_log_changed_idx
  ON cash_transaction_log (tenant_id, changed_at DESC);

-- For a database that ran the first version of this file, before acting_as existed.
ALTER TABLE cash_transaction_log ADD COLUMN IF NOT EXISTS acting_as_user_id UUID;
ALTER TABLE cash_transaction_log ADD COLUMN IF NOT EXISTS acting_as_name    TEXT;
