-- db/111_branch_features.sql
-- Branch model: feature access per branch per person (decided 2026-12-16, Andreas;
-- needed so BLV JERSEY's users keep exactly their Jersey features after the
-- account merge). .claude/docs/branch-model.md, "Access".
--
-- user_branches.features: the pages this person has in that branch, in the same
-- form as tenant_memberships.features (a JSON array of feature ids). NULL = the
-- same as their account features, which is every row today, so nothing changes
-- for anyone until an admin sets a branch's own features.
--
-- Account Admins span every branch and ignore it. Safe to re-run.

ALTER TABLE user_branches ADD COLUMN IF NOT EXISTS features jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_branches_features_array') THEN
    ALTER TABLE user_branches ADD CONSTRAINT user_branches_features_array
      CHECK (features IS NULL OR jsonb_typeof(features) = 'array');
  END IF;
END $$;

-- Check after running (read only):
--   SELECT data_type, is_nullable FROM information_schema.columns
--    WHERE table_name = 'user_branches' AND column_name = 'features';
--   SELECT count(*) FILTER (WHERE features IS NOT NULL) AS with_own_features FROM user_branches;
--   -- expect: jsonb, YES; 0
