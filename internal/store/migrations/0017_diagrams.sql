-- Diagrams: pages of the tree, as calendars are, drawn in Ink's own editor. doc is the drawing as the web app writes
-- it (shapes, containers and the lines between them); version counts its saves, so that of two people saving at once
-- the later one is asked what to do instead of overwriting the other unseen.
CREATE TABLE diagrams (
    id         UUID PRIMARY KEY,
    vault_id   UUID NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
    folder_id  UUID,
    name       TEXT NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 80),
    doc        JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(doc) = 'object'),
    version    INTEGER NOT NULL DEFAULT 1,
    created_by UUID REFERENCES users (id) ON DELETE SET NULL,
    updated_by UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (vault_id, id),
    FOREIGN KEY (vault_id, folder_id) REFERENCES folders (vault_id, id) ON DELETE SET NULL (folder_id)
);
CREATE UNIQUE INDEX diagrams_name_key ON diagrams (vault_id, lower(name));
