-- 95_user_branches.sql
-- Branch model, step 3a: who may see which branch, and the first per-branch setting
-- (breaks). See .claude/docs/branch-model.md, "Access" and "Per-branch settings".
--
-- Invisible: no access rows are created, so every user still spans every branch,
-- and no branch overrides anything, so every branch uses the account's settings.
-- Safe to re-run.

-- ── 1. Branch access ──────────────────────────────────────────────────────────
-- A row: this user works in this branch. A user with no rows, or an account admin,
-- spans every branch of the account. role 'admin' = administers that branch.
-- Same shape as time_approval_exclusions (db/72): account, user, scoped entity.
CREATE TABLE IF NOT EXISTS user_branches (
  tenant_id  uuid        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    uuid        NOT NULL,
  branch_id  uuid        NOT NULL,
  role       text        NOT NULL DEFAULT 'member',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, branch_id),
  -- Never another account's branch
  CONSTRAINT user_branches_branch_fk FOREIGN KEY (tenant_id, branch_id)
    REFERENCES branches (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT user_branches_role_chk CHECK (role IN ('member', 'admin'))
);

-- Every scoped request asks "which branches may this user see?"
CREATE INDEX IF NOT EXISTS idx_user_branches_lookup ON user_branches (tenant_id, user_id);

-- ── 2. Per-branch break settings ─────────────────────────────────────────────
-- NULL = same as the whole business (tenants.break_*). Both columns are one
-- setting: set together, cleared together.
ALTER TABLE branches ADD COLUMN IF NOT EXISTS break_flexible_enabled boolean;
ALTER TABLE branches ADD COLUMN IF NOT EXISTS break_fixed_minutes    integer[];

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_breaks_together_chk') THEN
    ALTER TABLE branches ADD CONSTRAINT branches_breaks_together_chk
      CHECK ((break_flexible_enabled IS NULL) = (break_fixed_minutes IS NULL));
  END IF;
END $$;

-- Check after running: user_branches exists and is empty; no branch overrides breaks.
--   SELECT (SELECT count(*) FROM user_branches) AS access_rows,
--          (SELECT count(*) FROM branches WHERE break_flexible_enabled IS NOT NULL) AS break_overrides,
--          (SELECT count(*) FROM branches) AS branches;
