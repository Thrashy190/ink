-- Boards and calendars as pages. A board stays in its creator's own planner ("personal", as boards were) or goes
-- into the vault's tree ("tree", in folder_id; null is the root), where whoever sees that folder sees it and whoever
-- may edit the folder edits it. A calendar is always a page of the tree; events with no calendar are the person's
-- own, as they were. Deleting a folder moves its pages to the root: boards and calendars have no history to bring
-- them back from.
ALTER TABLE boards ADD COLUMN place TEXT NOT NULL DEFAULT 'personal' CHECK (place IN ('personal', 'tree')),
    ADD COLUMN folder_id UUID;
ALTER TABLE boards ADD CONSTRAINT boards_folder_fkey
    FOREIGN KEY (vault_id, folder_id) REFERENCES folders (vault_id, id) ON DELETE SET NULL (folder_id);
ALTER TABLE boards ADD CONSTRAINT boards_folder_place_check CHECK (place = 'tree' OR folder_id IS NULL);
DROP INDEX boards_name_key;
CREATE UNIQUE INDEX boards_name_key ON boards (vault_id, owner_id, lower(name)) WHERE place = 'personal';
CREATE UNIQUE INDEX boards_page_name_key ON boards (vault_id, lower(name)) WHERE place = 'tree';

CREATE TABLE calendars (
    id         UUID PRIMARY KEY,
    vault_id   UUID NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
    folder_id  UUID,
    name       TEXT NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 80),
    color      TEXT NOT NULL CHECK (color ~ '^#[0-9a-f]{6}$'),
    created_by UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (vault_id, id),
    FOREIGN KEY (vault_id, folder_id) REFERENCES folders (vault_id, id) ON DELETE SET NULL (folder_id)
);
CREATE UNIQUE INDEX calendars_name_key ON calendars (vault_id, lower(name));

ALTER TABLE events ADD COLUMN calendar_id UUID;
ALTER TABLE events ADD CONSTRAINT events_calendar_fkey
    FOREIGN KEY (vault_id, calendar_id) REFERENCES calendars (vault_id, id) ON DELETE CASCADE;
CREATE INDEX events_calendar_idx ON events (calendar_id) WHERE calendar_id IS NOT NULL;
