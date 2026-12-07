-- People who can sign in. A local account has a password hash; an SSO account is tied to its provider's subject and
-- may have no password at all. Usernames are lower case, so they can be @mentioned.
CREATE TABLE users (
    id            UUID PRIMARY KEY,
    username      TEXT NOT NULL CHECK (username ~ '^[a-z0-9]([a-z0-9._-]{0,38}[a-z0-9])?$'),
    display_name  TEXT NOT NULL DEFAULT '' CHECK (length(display_name) <= 100),
    email         TEXT NOT NULL DEFAULT '' CHECK (length(email) <= 320),
    password_hash TEXT,
    oidc_issuer   TEXT,
    oidc_subject  TEXT,
    is_admin      BOOLEAN NOT NULL DEFAULT false,
    disabled      BOOLEAN NOT NULL DEFAULT false,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login_at TIMESTAMPTZ,
    CHECK ((oidc_issuer IS NULL) = (oidc_subject IS NULL))
);
CREATE UNIQUE INDEX users_username_key ON users (username);
CREATE UNIQUE INDEX users_oidc_key ON users (oidc_issuer, oidc_subject) WHERE oidc_subject IS NOT NULL;

-- A session is a signed-in browser. Only a hash of its token is kept, so a copy of the database signs nobody in.
-- id_token is the SSO provider's, kept to end the session there too on sign-out.
CREATE TABLE sessions (
    token_hash   BYTEA PRIMARY KEY,
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at   TIMESTAMPTZ NOT NULL,
    ip           TEXT NOT NULL DEFAULT '',
    user_agent   TEXT NOT NULL DEFAULT '',
    id_token     TEXT NOT NULL DEFAULT ''
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- One-time links to set a password: for a new account, or to reset one. Hashed like sessions; one per person.
CREATE TABLE password_links (
    token_hash BYTEA PRIMARY KEY,
    user_id    UUID NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
);
