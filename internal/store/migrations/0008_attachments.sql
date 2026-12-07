-- Attachments: images and PDFs, kept on disk (internal/files); here only what they are and where they sit in the
-- tree. Names are unique in a vault, ignoring case, as ![[name]] finds them by name.
CREATE TABLE attachments (
    id         UUID PRIMARY KEY,
    vault_id   UUID NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
    folder_id  UUID,
    name       TEXT NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 200),
    mime       TEXT NOT NULL,
    size       BIGINT NOT NULL CHECK (size >= 0),
    created_by UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (vault_id, folder_id) REFERENCES folders (vault_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX attachments_name_key ON attachments (vault_id, lower(name));

-- A vault's settings, chosen by its owners: where attachments go, for now.
ALTER TABLE vaults ADD COLUMN settings JSONB NOT NULL DEFAULT '{}';
