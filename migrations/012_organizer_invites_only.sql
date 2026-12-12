-- Organizer channel invites used to go to everyone who signed in. They now go
-- only to org members (new dedupe key "organizer_channel:<user id>"), so drop
-- old invites that were never delivered to people who aren't organizers.
-- Organizers' undelivered old invites are dropped too; the startup backfill
-- queues them again under the new key.
DELETE FROM outbox
WHERE kind = 'organizer_invite'
  AND status IN ('pending', 'failed')
  AND dedupe_key LIKE 'organizer_invite:%';
