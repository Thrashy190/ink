-- Earlier drawings of diagrams, for owners to look back at and restore, as notes have: one is kept when someone starts
-- drawing on a diagram after a while, and before a version is restored. They go with their diagram.
CREATE TABLE diagram_versions (
    id         BIGSERIAL PRIMARY KEY,
    vault_id   UUID NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
    diagram_id UUID NOT NULL REFERENCES diagrams (id) ON DELETE CASCADE,
    doc        JSONB NOT NULL,
    user_id    UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX diagram_versions_diagram_idx ON diagram_versions (diagram_id, id DESC);
CREATE INDEX diagram_versions_age_idx ON diagram_versions (created_at);
