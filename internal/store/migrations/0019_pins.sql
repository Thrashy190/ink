-- What each person pins to the top of the sidebar in a vault: notes and pages of the tree, in their order. Their own,
-- whatever their role; something pinned that is deleted, or no longer reached, simply does not show.
CREATE TABLE pins (
    user_id  UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    vault_id UUID NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
    kind     TEXT NOT NULL CHECK (kind IN ('note', 'board', 'calendar', 'diagram')),
    item_id  UUID NOT NULL,
    position INTEGER NOT NULL,
    PRIMARY KEY (user_id, vault_id, kind, item_id)
);
