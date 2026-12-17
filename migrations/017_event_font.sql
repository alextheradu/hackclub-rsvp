-- Object key of the event's uploaded font in the R2 bucket, e.g.
-- fonts/12/ab12cd34ef56ab78.woff2. Used when the theme's font is "custom".
ALTER TABLE events ADD COLUMN font_key text;
