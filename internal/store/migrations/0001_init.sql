CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE folders (
    id         UUID PRIMARY KEY,
    name       TEXT NOT NULL CHECK (btrim(name) <> ''),
    parent_id  UUID REFERENCES folders (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (parent_id IS DISTINCT FROM id)
);

-- Folder names are unique among siblings, ignoring case. Root folders share the zero UUID as parent.
CREATE UNIQUE INDEX folders_sibling_name_key
    ON folders (COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'), lower(name));

CREATE TABLE notes (
    id         UUID PRIMARY KEY,
    title      TEXT NOT NULL CHECK (btrim(title) <> ''),
    folder_id  UUID REFERENCES folders (id) ON DELETE CASCADE,
    content    TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- 'simple' keeps words as written: notes mix languages, so no stemming.
    search     TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('simple', title), 'A') || setweight(to_tsvector('simple', content), 'B')
    ) STORED
);

-- [[Links]] resolve by title, so titles are unique across the whole vault, ignoring case.
CREATE UNIQUE INDEX notes_title_key ON notes (lower(title));
CREATE INDEX notes_folder_id_idx ON notes (folder_id);
CREATE INDEX notes_search_idx ON notes USING GIN (search);
-- Substring search (ILIKE) for things full-text search splits apart, such as #tags or code.
CREATE INDEX notes_title_trgm_idx ON notes USING GIN (title gin_trgm_ops);
CREATE INDEX notes_content_trgm_idx ON notes USING GIN (content gin_trgm_ops);

CREATE TABLE app_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
