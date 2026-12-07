-- Each vault may have an icon (the name of one of the web app's, web/src/lib/vaultIcons.ts) and a colour, chosen by
-- its owners, to tell vaults apart at a glance. Without them it shows Ink's mark.
ALTER TABLE vaults ADD COLUMN icon TEXT NOT NULL DEFAULT '' CHECK (icon ~ '^[a-z]{0,20}$'),
    ADD COLUMN color TEXT CHECK (color ~ '^#[0-9a-f]{6}$');
