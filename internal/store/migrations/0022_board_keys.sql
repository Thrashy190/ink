-- Keys as in Jira: each board has a key of two to six capitals and digits (WEB), unique in its vault, and its stories
-- and epics share one sequence of numbers on it: WEB-1, WEB-2… A number is never given twice on a board, even after
-- its card is deleted, so a key read anywhere names the same card or none. next_number is the board's next one.
ALTER TABLE boards ADD COLUMN key TEXT, ADD COLUMN next_number INTEGER NOT NULL DEFAULT 1 CHECK (next_number > 0);
ALTER TABLE epics ADD COLUMN number INTEGER;
ALTER TABLE stories ADD COLUMN number INTEGER;

-- The boards there were: the first three letters of their names (BRD with fewer than two), with a number after it when
-- another board of the vault has the same. New boards get theirs from the store (boardKey), which also takes the
-- initials of names of several words.
WITH base AS (
    SELECT id, vault_id, created_at, upper(left(regexp_replace(name, '[^A-Za-z]', '', 'g'), 3)) AS k FROM boards
), keyed AS (
    SELECT id, CASE WHEN length(k) >= 2 THEN k ELSE 'BRD' END AS k,
           row_number() OVER (PARTITION BY vault_id, CASE WHEN length(k) >= 2 THEN k ELSE 'BRD' END ORDER BY created_at, id) AS n
    FROM base
)
UPDATE boards b SET key = CASE WHEN keyed.n = 1 THEN keyed.k ELSE left(keyed.k, 6 - length(keyed.n::text)) || keyed.n END
FROM keyed WHERE keyed.id = b.id;

-- Their cards, numbered in the order they were made, epics and stories together
UPDATE epics e SET number = numbered.n FROM (
    SELECT kind, id, row_number() OVER (PARTITION BY board_id ORDER BY created_at, kind, id) AS n
    FROM (SELECT 'epic' AS kind, id, board_id, created_at FROM epics UNION ALL SELECT 'story', id, board_id, created_at FROM stories) cards
) numbered WHERE numbered.kind = 'epic' AND numbered.id = e.id;
UPDATE stories s SET number = numbered.n FROM (
    SELECT kind, id, row_number() OVER (PARTITION BY board_id ORDER BY created_at, kind, id) AS n
    FROM (SELECT 'epic' AS kind, id, board_id, created_at FROM epics UNION ALL SELECT 'story', id, board_id, created_at FROM stories) cards
) numbered WHERE numbered.kind = 'story' AND numbered.id = s.id;
UPDATE boards b SET next_number = 1 + (SELECT count(*) FROM epics WHERE board_id = b.id) + (SELECT count(*) FROM stories WHERE board_id = b.id);

ALTER TABLE boards ALTER COLUMN key SET NOT NULL, ADD CONSTRAINT boards_key_check CHECK (key ~ '^[A-Z][A-Z0-9]{1,5}$');
CREATE UNIQUE INDEX boards_key_idx ON boards (vault_id, key);
ALTER TABLE epics ALTER COLUMN number SET NOT NULL, ADD CONSTRAINT epics_number_key UNIQUE (board_id, number);
ALTER TABLE stories ALTER COLUMN number SET NOT NULL, ADD CONSTRAINT stories_number_key UNIQUE (board_id, number);
