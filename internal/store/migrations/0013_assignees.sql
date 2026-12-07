-- A story on a board of the tree can be assigned to someone who reaches the board; they hear of it, and see it in
-- Today. Stories on someone's own board are theirs already.
ALTER TABLE stories ADD COLUMN assignee_id UUID REFERENCES users (id) ON DELETE SET NULL;
CREATE INDEX stories_assignee_idx ON stories (assignee_id) WHERE assignee_id IS NOT NULL;

ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('mention', 'member', 'role', 'share', 'assign'));
-- What opening a notification shows, besides a note: "story:<board>:<story>"
ALTER TABLE notifications ADD COLUMN target TEXT NOT NULL DEFAULT '';
