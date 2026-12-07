-- Sharing part of a vault with someone who is not a member of it: a folder with everything in it, now and later, or a
-- single note. They see the vault as a guest, with only what was shared with them.
ALTER TABLE notes ADD CONSTRAINT notes_vault_id_key UNIQUE (vault_id, id);

CREATE TABLE shares (
    id         UUID PRIMARY KEY,
    vault_id   UUID NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
    folder_id  UUID,
    note_id    UUID,
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role       TEXT NOT NULL CHECK (role IN ('editor', 'reader')),
    created_by UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((folder_id IS NULL) <> (note_id IS NULL)),
    FOREIGN KEY (vault_id, folder_id) REFERENCES folders (vault_id, id) ON DELETE CASCADE,
    FOREIGN KEY (vault_id, note_id) REFERENCES notes (vault_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX shares_folder_key ON shares (folder_id, user_id) WHERE folder_id IS NOT NULL;
CREATE UNIQUE INDEX shares_note_key ON shares (note_id, user_id) WHERE note_id IS NOT NULL;
CREATE INDEX shares_user_idx ON shares (user_id, vault_id);
