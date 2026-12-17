-- Object key of the event's logo in the R2 bucket, e.g. logos/12/ab12cd34ef56ab78.png.
-- A new upload gets a new key, so a logo's URL can be cached forever.
ALTER TABLE events ADD COLUMN logo_key text;
