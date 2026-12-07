-- What happened in a vault, for its owners: notes and folders created, renamed, moved, edited, deleted or restored,
-- and who joined, left or had something shared with them. Title is the note's or folder's name then; detail, what
-- the action needs besides (a rename's old title, a role, where something moved).
CREATE TABLE activity (
    id         BIGSERIAL PRIMARY KEY,
    vault_id   UUID NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
    user_id    UUID REFERENCES users (id) ON DELETE SET NULL,
    action     TEXT NOT NULL,
    note_id    UUID,
    folder_id  UUID,
    title      TEXT NOT NULL DEFAULT '',
    detail     TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX activity_vault_idx ON activity (vault_id, id DESC);
CREATE INDEX activity_edits_idx ON activity (note_id, user_id, created_at DESC) WHERE action = 'note.edit';

-- Earlier text of notes, for owners to look back at and restore. They stay after their note is deleted, so it can be
-- brought back (note_id and folder_id are not foreign keys for that reason). user_id is who changed the note after
-- this text was kept.
CREATE TABLE note_versions (
    id         BIGSERIAL PRIMARY KEY,
    vault_id   UUID NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
    note_id    UUID NOT NULL,
    folder_id  UUID,
    title      TEXT NOT NULL,
    content    TEXT NOT NULL,
    user_id    UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX note_versions_note_idx ON note_versions (note_id, id DESC);
CREATE INDEX note_versions_age_idx ON note_versions (created_at);
