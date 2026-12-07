-- An all-day event that does not repeat can last several days, from day to last_day (holidays from the 10th to the
-- 14th). Without last_day it is one day, as before.
ALTER TABLE events ADD COLUMN last_day DATE,
    ADD CONSTRAINT events_last_day_check CHECK (last_day IS NULL OR (last_day > day AND starts IS NULL AND repeat = ''));
