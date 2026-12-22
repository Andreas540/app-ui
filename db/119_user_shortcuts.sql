-- db/119_user_shortcuts.sql
-- Each user's quick-access shortcuts (top bar, set in App Settings), per account,
-- so they follow the person to every device. Until now they lived in the browser
-- (localStorage 'userSettings'), shared by everyone using that browser.
--
-- One row per user and account; shortcuts is the ordered list of feature ids (at
-- most 4). No row = never saved on the server: the app then offers the browser's
-- old list once, so nobody loses theirs.
--
-- A SuperAdmin impersonating a user reads and edits that user's row, as with the
-- user's own list order (user_list_sort, db/89).
--
-- Account merge (db/117): a user's row moves with the merged-in account unless they
-- already have one in the receiving account, which is then kept.
--
-- Additive and safe to re-run. Run BEFORE the code goes live.

CREATE TABLE IF NOT EXISTS user_shortcuts (
  user_id    uuid        NOT NULL,
  tenant_id  uuid        NOT NULL,
  shortcuts  jsonb       NOT NULL DEFAULT '[]',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, tenant_id),
  CONSTRAINT user_shortcuts_is_list CHECK (jsonb_typeof(shortcuts) = 'array' AND jsonb_array_length(shortcuts) <= 4)
);

-- Check after running (expect: true, 0):
--   SELECT to_regclass('user_shortcuts') IS NOT NULL AS table_exists,
--          (SELECT count(*) FROM user_shortcuts) AS rows;
