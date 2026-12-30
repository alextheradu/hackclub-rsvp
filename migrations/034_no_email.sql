-- The app no longer sends email. Drops what never went out. The channel check
-- still allows 'email': the version being replaced writes it until it stops.
DELETE FROM outbox WHERE channel = 'email' AND status <> 'sent';
