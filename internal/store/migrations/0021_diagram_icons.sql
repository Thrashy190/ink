-- Icons people upload to draw with in the vault's diagrams, such as a cloud provider's set they downloaded and whose
-- terms they accepted (Ink ships none of those). Their files are on disk with attachments' (internal/files); here
-- only what they are. Names need not be unique: a drawing refers to an icon by its id.
CREATE TABLE diagram_icons (
    id         UUID PRIMARY KEY,
    vault_id   UUID NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
    name       TEXT NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 120),
    mime       TEXT NOT NULL,
    size       BIGINT NOT NULL CHECK (size >= 0),
    created_by UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX diagram_icons_vault ON diagram_icons (vault_id, lower(name));
