-- Where a visitor or RSVP came from: the ?ref=slack on a shared link. Empty
-- when the link had none, and for everything recorded before this.
ALTER TABLE event_views ADD COLUMN ref text;
ALTER TABLE rsvps ADD COLUMN ref text;
