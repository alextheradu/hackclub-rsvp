-- Signing out raises this, which ends every session the person has: a session
-- carries the number it was made with and only works while they match.
ALTER TABLE users ADD COLUMN session_version integer NOT NULL DEFAULT 0;
