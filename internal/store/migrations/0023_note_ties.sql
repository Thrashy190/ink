-- A note tied to a card or to an event: a story's notes, a meeting's. One for each story or epic, and one for each day
-- of an event (each meeting of a routine has its own). The note is the vault's, as any other; deleting what it is tied
-- to unties it. The API checks that what a note is tied to is in the note's vault.
ALTER TABLE notes ADD COLUMN story_id UUID REFERENCES stories (id) ON DELETE SET NULL,
    ADD COLUMN epic_id UUID REFERENCES epics (id) ON DELETE SET NULL,
    ADD COLUMN event_id UUID REFERENCES events (id) ON DELETE SET NULL,
    ADD COLUMN event_day DATE,
    ADD CONSTRAINT notes_tie_check CHECK (num_nonnulls(story_id, epic_id, event_id) <= 1 AND (event_id IS NULL OR event_day IS NOT NULL));
CREATE UNIQUE INDEX notes_story_key ON notes (story_id) WHERE story_id IS NOT NULL;
CREATE UNIQUE INDEX notes_epic_key ON notes (epic_id) WHERE epic_id IS NOT NULL;
CREATE UNIQUE INDEX notes_event_key ON notes (event_id, event_day) WHERE event_id IS NOT NULL;
