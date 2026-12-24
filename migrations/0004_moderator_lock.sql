-- A moderator's HIDDEN/CLOSED decision must not be reversible by the stream owner.
ALTER TABLE streams ADD COLUMN moderator_locked INTEGER NOT NULL DEFAULT 0 CHECK (moderator_locked IN (0, 1));

-- Streams already hidden or closed with a moderation note stay locked.
UPDATE streams SET moderator_locked = 1 WHERE status <> 'LIVE' AND moderation_note <> '';
