-- Set by a site admin. A banned user can't sign in and existing sessions stop working.
ALTER TABLE users ADD COLUMN banned_at timestamptz;
