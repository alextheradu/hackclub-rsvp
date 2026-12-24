-- Someone who RSVPs from Slack without ever signing in has no email. Their
-- hca_id is "slack:<Slack ID>" until their first sign-in claims the row.
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
