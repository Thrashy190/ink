-- Areas are the responsibilities tasks and boards are grouped by: work, home, university…
CREATE TABLE areas (
    id         UUID PRIMARY KEY,
    name       TEXT NOT NULL CHECK (btrim(name) <> ''),
    color      TEXT NOT NULL CHECK (color ~ '^#[0-9a-f]{6}$'),
    position   DOUBLE PRECISION NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX areas_name_key ON areas (lower(name));

-- A task is a small, concrete action planned for a day. A one-off task that is not done stays due until it is
-- (done_on). A repeating task (repeat <> '') happens on the days its rule gives, from day on, and checks holds the
-- days it was done: a missed day does not pile up.
CREATE TABLE tasks (
    id         UUID PRIMARY KEY,
    title      TEXT NOT NULL CHECK (btrim(title) <> ''),
    area_id    UUID REFERENCES areas (id) ON DELETE SET NULL,
    day        DATE NOT NULL,
    repeat     TEXT NOT NULL DEFAULT '' CHECK (repeat ~ '^(|daily|monthly|weekly:[1-7](,[1-7])*)$'),
    done_on    DATE,
    checks     DATE[] NOT NULL DEFAULT '{}',
    position   DOUBLE PRECISION NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (repeat = '' OR done_on IS NULL)
);
CREATE INDEX tasks_day_idx ON tasks (day);
CREATE INDEX tasks_done_on_idx ON tasks (done_on);

-- Events have a time of day or last all day (both times null). They never span days: a time is local wall-clock time.
CREATE TABLE events (
    id         UUID PRIMARY KEY,
    title      TEXT NOT NULL CHECK (btrim(title) <> ''),
    day        DATE NOT NULL,
    starts     TIME,
    ends       TIME,
    area_id    UUID REFERENCES areas (id) ON DELETE SET NULL,
    notes      TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((starts IS NULL) = (ends IS NULL)),
    CHECK (ends IS NULL OR ends > starts)
);
CREATE INDEX events_day_idx ON events (day);

-- Kanban boards: columns in order, stories in columns, and epics a story can belong to.
CREATE TABLE boards (
    id         UUID PRIMARY KEY,
    name       TEXT NOT NULL CHECK (btrim(name) <> ''),
    area_id    UUID REFERENCES areas (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX boards_name_key ON boards (lower(name));

CREATE TABLE board_columns (
    id       UUID PRIMARY KEY,
    board_id UUID NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    name     TEXT NOT NULL CHECK (btrim(name) <> ''),
    position DOUBLE PRECISION NOT NULL,
    UNIQUE (board_id, id)
);

CREATE TABLE epics (
    id          UUID PRIMARY KEY,
    board_id    UUID NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    title       TEXT NOT NULL CHECK (btrim(title) <> ''),
    color       TEXT NOT NULL CHECK (color ~ '^#[0-9a-f]{6}$'),
    description TEXT NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (board_id, id)
);

-- The composite keys keep a story's column and epic on the story's own board. A column with stories cannot be
-- deleted (NO ACTION, checked at the end of the statement, so deleting a whole board still cascades).
CREATE TABLE stories (
    id          UUID PRIMARY KEY,
    board_id    UUID NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    column_id   UUID NOT NULL,
    epic_id     UUID,
    title       TEXT NOT NULL CHECK (btrim(title) <> ''),
    description TEXT NOT NULL DEFAULT '',
    due_on      DATE,
    position    DOUBLE PRECISION NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (board_id, column_id) REFERENCES board_columns (board_id, id),
    FOREIGN KEY (board_id, epic_id) REFERENCES epics (board_id, id) ON DELETE SET NULL (epic_id)
);
CREATE INDEX stories_board_idx ON stories (board_id);
CREATE INDEX stories_due_on_idx ON stories (due_on) WHERE due_on IS NOT NULL;
