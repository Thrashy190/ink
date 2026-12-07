-- What happened that concerns someone: they were @mentioned, added to a vault or given another role in it, or
-- something was shared with them.
-- Title is what to show (a note's title, a folder's name), kept as it was then; the note may be deleted since, which
-- leaves the notification, which then opens nothing.
CREATE TABLE notifications (
    id         UUID PRIMARY KEY,
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('mention', 'member', 'role', 'share')),
    vault_id   UUID REFERENCES vaults (id) ON DELETE CASCADE,
    note_id    UUID,
    actor_id   UUID REFERENCES users (id) ON DELETE SET NULL,
    title      TEXT NOT NULL DEFAULT '',
    detail     TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    read_at    TIMESTAMPTZ
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);
