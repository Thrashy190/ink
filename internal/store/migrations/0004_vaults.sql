-- Vaults. Everything written and planned in Ink lives in a vault. Notes and folders belong to the vault and are
-- shared by its members; areas, tasks, events and boards belong to one member inside it.
CREATE TABLE vaults (
    id         UUID PRIMARY KEY,
    name       TEXT NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 80),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- owner: everything, including who else is a member; editor: writes notes and folders; reader: reads them.
CREATE TABLE vault_members (
    vault_id   UUID NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role       TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'reader')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (vault_id, user_id)
);
CREATE INDEX vault_members_user_idx ON vault_members (user_id);

ALTER TABLE folders ADD COLUMN vault_id UUID REFERENCES vaults (id) ON DELETE CASCADE;
ALTER TABLE notes ADD COLUMN vault_id UUID REFERENCES vaults (id) ON DELETE CASCADE;
-- owner_id is null only for what Ink held before it had accounts, until the first account takes it (CreateUser).
ALTER TABLE areas ADD COLUMN vault_id UUID REFERENCES vaults (id) ON DELETE CASCADE,
                  ADD COLUMN owner_id UUID REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE tasks ADD COLUMN vault_id UUID REFERENCES vaults (id) ON DELETE CASCADE,
                  ADD COLUMN owner_id UUID REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE events ADD COLUMN vault_id UUID REFERENCES vaults (id) ON DELETE CASCADE,
                   ADD COLUMN owner_id UUID REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE boards ADD COLUMN vault_id UUID REFERENCES vaults (id) ON DELETE CASCADE,
                   ADD COLUMN owner_id UUID REFERENCES users (id) ON DELETE CASCADE;

-- Each account gets a vault of its own. What Ink held before goes to the first admin's (or, with no accounts yet, to
-- a vault the first account created will take).
DO $$
DECLARE
    u          RECORD;
    vault      UUID;
    heir       UUID;
    heir_vault UUID;
BEGIN
    FOR u IN SELECT id FROM users ORDER BY is_admin DESC, created_at LOOP
        vault := gen_random_uuid();
        INSERT INTO vaults (id, name) VALUES (vault, 'Personal');
        INSERT INTO vault_members (vault_id, user_id, role) VALUES (vault, u.id, 'owner');
        IF heir IS NULL THEN
            heir := u.id;
            heir_vault := vault;
        END IF;
    END LOOP;
    IF heir_vault IS NULL AND (EXISTS (SELECT 1 FROM notes) OR EXISTS (SELECT 1 FROM folders)
            OR EXISTS (SELECT 1 FROM areas) OR EXISTS (SELECT 1 FROM tasks)
            OR EXISTS (SELECT 1 FROM events) OR EXISTS (SELECT 1 FROM boards)) THEN
        heir_vault := gen_random_uuid();
        INSERT INTO vaults (id, name) VALUES (heir_vault, 'Personal');
    END IF;
    UPDATE folders SET vault_id = heir_vault;
    UPDATE notes SET vault_id = heir_vault;
    UPDATE areas SET vault_id = heir_vault, owner_id = heir;
    UPDATE tasks SET vault_id = heir_vault, owner_id = heir;
    UPDATE events SET vault_id = heir_vault, owner_id = heir;
    UPDATE boards SET vault_id = heir_vault, owner_id = heir;
END $$;

-- Folders: names unique among siblings in a vault; a parent is always in the folder's own vault.
ALTER TABLE folders ALTER COLUMN vault_id SET NOT NULL;
ALTER TABLE folders ADD CONSTRAINT folders_vault_id_key UNIQUE (vault_id, id);
ALTER TABLE folders DROP CONSTRAINT folders_parent_id_fkey;
ALTER TABLE folders ADD CONSTRAINT folders_parent_fkey
    FOREIGN KEY (vault_id, parent_id) REFERENCES folders (vault_id, id) ON DELETE CASCADE;
DROP INDEX folders_sibling_name_key;
CREATE UNIQUE INDEX folders_sibling_name_key
    ON folders (vault_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'), lower(name));

-- Notes: [[links]] resolve by title inside a vault, so titles are unique in it; a note's folder is in its vault.
ALTER TABLE notes ALTER COLUMN vault_id SET NOT NULL;
ALTER TABLE notes DROP CONSTRAINT notes_folder_id_fkey;
ALTER TABLE notes ADD CONSTRAINT notes_folder_fkey
    FOREIGN KEY (vault_id, folder_id) REFERENCES folders (vault_id, id) ON DELETE CASCADE;
DROP INDEX notes_title_key;
CREATE UNIQUE INDEX notes_title_key ON notes (vault_id, lower(title));

-- Areas, tasks, events and boards: one member's, in one vault. A task, event or board can only be in an area of the
-- same person in the same vault.
ALTER TABLE areas ALTER COLUMN vault_id SET NOT NULL;
ALTER TABLE areas ADD CONSTRAINT areas_scope_key UNIQUE (vault_id, owner_id, id);
DROP INDEX areas_name_key;
CREATE UNIQUE INDEX areas_name_key ON areas (vault_id, owner_id, lower(name));

ALTER TABLE tasks ALTER COLUMN vault_id SET NOT NULL;
ALTER TABLE tasks DROP CONSTRAINT tasks_area_id_fkey;
ALTER TABLE tasks ADD CONSTRAINT tasks_area_fkey
    FOREIGN KEY (vault_id, owner_id, area_id) REFERENCES areas (vault_id, owner_id, id) ON DELETE SET NULL (area_id);
CREATE INDEX tasks_scope_idx ON tasks (vault_id, owner_id);

ALTER TABLE events ALTER COLUMN vault_id SET NOT NULL;
ALTER TABLE events DROP CONSTRAINT events_area_id_fkey;
ALTER TABLE events ADD CONSTRAINT events_area_fkey
    FOREIGN KEY (vault_id, owner_id, area_id) REFERENCES areas (vault_id, owner_id, id) ON DELETE SET NULL (area_id);
CREATE INDEX events_scope_idx ON events (vault_id, owner_id, day);

ALTER TABLE boards ALTER COLUMN vault_id SET NOT NULL;
ALTER TABLE boards DROP CONSTRAINT boards_area_id_fkey;
ALTER TABLE boards ADD CONSTRAINT boards_area_fkey
    FOREIGN KEY (vault_id, owner_id, area_id) REFERENCES areas (vault_id, owner_id, id) ON DELETE SET NULL (area_id);
DROP INDEX boards_name_key;
CREATE UNIQUE INDEX boards_name_key ON boards (vault_id, owner_id, lower(name));
