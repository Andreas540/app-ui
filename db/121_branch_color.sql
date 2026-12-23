-- db/121: a branch's own colour, for telling its records apart while several
-- branches are in view (a stripe on each record, a dot in the branch picker).
--
-- NULL = the main colour of the branch's theme (or of the account's theme). Set in
-- Admin > Branches. Additive: one nullable column, nothing else changes. The app
-- reads it so that it works before this has run (every branch then uses its
-- theme's colour), so it can run before or after the code.
--
-- Check afterwards:
--   SELECT data_type FROM information_schema.columns
--    WHERE table_name = 'branches' AND column_name = 'stripe_color';
--   -- expect: text
--   SELECT count(*) FROM pg_constraint WHERE conname = 'branches_stripe_color_chk';
--   -- expect: 1

ALTER TABLE branches ADD COLUMN IF NOT EXISTS stripe_color text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_stripe_color_chk') THEN
    ALTER TABLE branches ADD CONSTRAINT branches_stripe_color_chk
      CHECK (stripe_color IS NULL OR stripe_color ~ '^#[0-9a-f]{6}$');
  END IF;
END $$;
