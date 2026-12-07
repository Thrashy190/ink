-- Routines: events that repeat, as tasks do, on the days a rule gives, from day on and until until (a date range when
-- set). A routine is on the calendar only, or checkable: checks lists the days it was done. Rules gain "every:N" (every
-- N days from the first), and tasks a last day too.
ALTER TABLE tasks DROP CONSTRAINT tasks_repeat_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_repeat_check
    CHECK (repeat ~ '^(|daily|monthly|every:[1-9][0-9]*|weekly:[1-7](,[1-7])*)$');
ALTER TABLE tasks ADD COLUMN until DATE;
ALTER TABLE tasks ADD CONSTRAINT tasks_until_check CHECK (until IS NULL OR (repeat <> '' AND until >= day));

ALTER TABLE events ADD COLUMN repeat TEXT NOT NULL DEFAULT ''
        CHECK (repeat ~ '^(|daily|monthly|every:[1-9][0-9]*|weekly:[1-7](,[1-7])*)$'),
    ADD COLUMN until DATE,
    ADD COLUMN checkable BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN checks DATE[] NOT NULL DEFAULT '{}';
ALTER TABLE events ADD CONSTRAINT events_until_check CHECK (until IS NULL OR (repeat <> '' AND until >= day));
CREATE INDEX events_routines_idx ON events (vault_id, owner_id) WHERE repeat <> '';
