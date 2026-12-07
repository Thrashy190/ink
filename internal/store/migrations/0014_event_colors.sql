-- An event may have its own colour; without one (NULL) it takes its area's, or its calendar's on a calendar page.
ALTER TABLE events ADD COLUMN color TEXT CHECK (color ~ '^#[0-9a-f]{6}$');
