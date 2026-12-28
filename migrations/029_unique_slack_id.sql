-- Hack Club Auth gives a Slack account to one person at a time, so when two
-- rows hold the same one, all but the latest sign-in are out of date.
UPDATE users SET slack_id = NULL WHERE slack_id = '';
UPDATE users u SET slack_id = NULL
WHERE slack_id IS NOT NULL
  AND id <> (
    SELECT o.id FROM users o WHERE o.slack_id = u.slack_id
    ORDER BY o.last_login_at DESC NULLS LAST, o.id DESC
    LIMIT 1);
CREATE UNIQUE INDEX users_slack_id_key ON users (slack_id) WHERE slack_id IS NOT NULL;
