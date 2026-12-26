-- When someone first used the sign-up button, as opposed to only signing in to
-- RSVP. They're invited to the organizer Slack channel. Where past sign-ins
-- came from wasn't recorded, so count everyone who never RSVPed.
ALTER TABLE users ADD COLUMN signed_up_at timestamptz;
UPDATE users u SET signed_up_at = created_at
WHERE last_login_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM rsvps r WHERE r.user_id = u.id);
