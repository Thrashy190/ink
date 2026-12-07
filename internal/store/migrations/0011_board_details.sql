-- Jira-like boards: what a card is (a story, a task or a bug), labels to tell cards apart, and which cards wait for
-- others. Labels and blockers stay on one board, as epics and columns do.
ALTER TABLE stories ADD COLUMN kind TEXT NOT NULL DEFAULT 'story' CHECK (kind IN ('story', 'task', 'bug'));
ALTER TABLE stories ADD CONSTRAINT stories_board_id_key UNIQUE (board_id, id);

CREATE TABLE labels (
    id       UUID PRIMARY KEY,
    board_id UUID NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    name     TEXT NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 40),
    color    TEXT NOT NULL CHECK (color ~ '^#[0-9a-f]{6}$'),
    UNIQUE (board_id, id)
);
CREATE UNIQUE INDEX labels_name_key ON labels (board_id, lower(name));

CREATE TABLE story_labels (
    board_id UUID NOT NULL,
    story_id UUID NOT NULL,
    label_id UUID NOT NULL,
    PRIMARY KEY (story_id, label_id),
    FOREIGN KEY (board_id, story_id) REFERENCES stories (board_id, id) ON DELETE CASCADE,
    FOREIGN KEY (board_id, label_id) REFERENCES labels (board_id, id) ON DELETE CASCADE
);

-- story_id waits for blocked_by. Ink refuses a wait that would come back round to the story (StoryPatch.BlockedBy).
CREATE TABLE story_blockers (
    board_id   UUID NOT NULL,
    story_id   UUID NOT NULL,
    blocked_by UUID NOT NULL,
    PRIMARY KEY (story_id, blocked_by),
    CHECK (story_id <> blocked_by),
    FOREIGN KEY (board_id, story_id) REFERENCES stories (board_id, id) ON DELETE CASCADE,
    FOREIGN KEY (board_id, blocked_by) REFERENCES stories (board_id, id) ON DELETE CASCADE
);
CREATE INDEX story_blockers_by_idx ON story_blockers (blocked_by);

-- What each person chooses for themselves, in every vault (UserSettings).
ALTER TABLE users ADD COLUMN settings JSONB NOT NULL DEFAULT '{}';
