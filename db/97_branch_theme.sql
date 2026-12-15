-- db/97_branch_theme.sql
-- Branch model step 3: theme per branch.
--
-- The account's theme stays where it is (tenants.ui_config.theme.overrideSkin /
-- overrideMode, set by SuperAdmin). A branch may override it with these two
-- columns; NULL means "same as the whole business". The user's branch theme is
-- resolved at login (auth-login / auth-verify) for users limited to one branch.
--
-- Additive and safe to re-run. The old code never reads these columns.

ALTER TABLE branches ADD COLUMN IF NOT EXISTS theme_skin text;
ALTER TABLE branches ADD COLUMN IF NOT EXISTS theme_mode text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_theme_chk') THEN
    ALTER TABLE branches ADD CONSTRAINT branches_theme_chk CHECK (
      (theme_skin IS NULL AND theme_mode IS NULL)
      OR (theme_skin IS NOT NULL AND theme_mode IS NOT NULL AND theme_mode IN ('dark', 'light'))
    );
  END IF;
END $$;

-- Check after running: both columns exist, no branch has a theme yet.
--   SELECT
--     (SELECT count(*) FROM information_schema.columns
--       WHERE table_name = 'branches' AND column_name IN ('theme_skin', 'theme_mode')) AS columns,
--     (SELECT count(*) FROM branches WHERE theme_skin IS NOT NULL) AS branch_themes;
--   -- expect: columns 2, branch_themes 0
