-- One day of a routine can be skipped (deleted alone) or changed alone, as Google Calendar does: skips lists the days
-- it no longer happens, and a day changed alone is an event of its own that remembers the routine and the day it
-- replaces (series_id, series_day). It goes with the routine when the routine is deleted.
ALTER TABLE events ADD COLUMN skips DATE[] NOT NULL DEFAULT '{}',
    ADD COLUMN series_id UUID REFERENCES events (id) ON DELETE CASCADE,
    ADD COLUMN series_day DATE,
    ADD CONSTRAINT events_series_check CHECK ((series_id IS NULL) = (series_day IS NULL) AND (series_id IS NULL OR repeat = ''));
CREATE INDEX events_series_idx ON events (series_id) WHERE series_id IS NOT NULL;
