-- A task's or a story's steps. checks holds the days a step was checked: a step of a one-off task or a story is done
-- once checked; a step of a repeating task is done on the days it was checked, so each day starts it over. Each day
-- keeps what was done in it (DayLog).
CREATE TABLE checklist_items (
    id         UUID PRIMARY KEY,
    task_id    UUID REFERENCES tasks (id) ON DELETE CASCADE,
    story_id   UUID REFERENCES stories (id) ON DELETE CASCADE,
    text       TEXT NOT NULL CHECK (btrim(text) <> '' AND length(text) <= 300),
    position   DOUBLE PRECISION NOT NULL DEFAULT 0,
    checks     DATE[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((task_id IS NULL) <> (story_id IS NULL))
);
CREATE INDEX checklist_task_idx ON checklist_items (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX checklist_story_idx ON checklist_items (story_id) WHERE story_id IS NOT NULL;
CREATE INDEX checklist_checks_idx ON checklist_items USING GIN (checks);

-- Each column of a board is to do, in progress or done, as Jira's status categories: a column such as Waiting or In
-- review counts as in progress, and a story is done when it reaches a done column. Boards keep their columns: the
-- first is to do, the last done, the rest in progress.
ALTER TABLE board_columns ADD COLUMN category TEXT NOT NULL DEFAULT 'doing' CHECK (category IN ('todo', 'doing', 'done'));
UPDATE board_columns c SET category = 'todo'
WHERE c.id = (SELECT f.id FROM board_columns f WHERE f.board_id = c.board_id ORDER BY f.position LIMIT 1);
UPDATE board_columns c SET category = 'done'
WHERE c.id = (SELECT l.id FROM board_columns l WHERE l.board_id = c.board_id ORDER BY l.position DESC LIMIT 1)
  AND (SELECT count(*) FROM board_columns n WHERE n.board_id = c.board_id) > 1;

-- The day a story reached a done column, for the day's log. Stories done already count from today.
ALTER TABLE stories ADD COLUMN done_on DATE;
UPDATE stories s SET done_on = CURRENT_DATE
FROM board_columns c WHERE c.id = s.column_id AND c.category = 'done';
