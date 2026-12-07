# Configuration

Ink reads its settings from environment variables. With Docker Compose, put them in a `.env` file next to `docker-compose.yml` (`cp .env.example .env`); variables set in your shell win over `.env`.

## Docker Compose

These are read by `docker-compose.yml`. All of them are optional.

| Variable | Default | What it is |
|---|---|---|
| `COMPOSE_PROFILES` | empty; `db` in `.env.example` | `db` starts the Postgres in `docker-compose.yml`. Leave it out when `DATABASE_URL` points at a Postgres you already run |
| `DATABASE_URL` | the bundled Postgres | Ink's connection string, for a Postgres you already run. See [Using your own Postgres](deployment.md#using-your-own-postgres) |
| `POSTGRES_USER` | `ink` | The bundled database's user |
| `POSTGRES_PASSWORD` | `ink` | The bundled database's password. Change it before the first start: the database keeps the password it was created with |
| `POSTGRES_DB` | `ink` | The bundled database's name |
| `INK_BIND` | `127.0.0.1` | The address on your computer where Ink answers. `127.0.0.1` keeps it to this computer, or to a reverse proxy running on it; `0.0.0.0` opens it to the network |
| `INK_PORT` | `8080` | The port on your computer where Ink answers: <http://localhost:8080> |
| `INK_IMAGE` | `ghcr.io/thrashy190/ink:latest` | The image to run. Pin a version (`ghcr.io/thrashy190/ink:0.2.0`) to update only when you choose, or use `ink:local` for one built from the source with `make docker` |
| `INK_SEED` | `true` | Passed to Ink: see below |
| `INK_DB_PORT` | `5433` | The port on your computer where the bundled Postgres answers, for development and tests. Only `127.0.0.1` can reach it. 5433 leaves 5432 free for a Postgres you may already run |

## The ink server

These are read by `ink serve`. The Docker image sets `INK_ADDR` and `INK_DATA_DIR`, and Docker Compose sets `DATABASE_URL`, `INK_SEED`, `INK_HISTORY_DAYS` and `INK_UPLOAD_MAX_MB`.

| Variable | Default | What it is |
|---|---|---|
| `DATABASE_URL` | `postgres://ink:ink@localhost:5433/ink?sslmode=disable` | The Postgres connection string. Ink waits up to 30 seconds for the database when it starts, then creates its tables |
| `INK_ADDR` | `127.0.0.1:8080` | Where Ink listens. `127.0.0.1` keeps it to this computer; `:8080` listens on every network interface, as the Docker image does |
| `INK_SEED` | `true` | Puts a few welcome notes in the vault each new account starts with. `false` starts it empty. Deleting the welcome notes later does not bring them back |
| `INK_DATA_DIR` | `data` (the image: `/data`) | Where attachments and diagrams' icons are kept, in `attachments/<vault>/<id>`: a volume in Docker Compose (`ink-data`). Back it up with the database |
| `INK_UPLOAD_MAX_MB` | `10` | The largest attachment accepted, in megabytes (1 to 1024). Only images (PNG, JPEG, GIF, WebP) and PDF are accepted, whatever their name says |
| `INK_HISTORY_DAYS` | `90` | How many days a vault's activity and its notes' earlier versions are kept, for its owners to look back at and restore. Each note keeps its last version, so a deleted note can always be brought back. `0` keeps everything |

## Signing in

Also read by `ink serve`, and passed through by `docker-compose.yml` from `.env`. [authentication.md](authentication.md) explains how signing in works and how to set up a provider. Leave `INK_AUTH` empty to choose on the setup screen instead.

| Variable | Default | What it is |
|---|---|---|
| `INK_AUTH` | empty: the setup screen asks | `local` for usernames and passwords kept by Ink, `oidc` for single sign-on. Set here, it wins over the setup screen's choice |
| `INK_PUBLIC_URL` | empty | The address people open Ink at, such as `https://ink.example.com`, with no path. Needed for SSO, which sends people back to it. With `https`, the session cookie is only sent over HTTPS |
| `INK_TRUSTED_PROXIES` | empty | Addresses or CIDR ranges of reverse proxies whose `X-Forwarded-For` and `X-Forwarded-Proto` Ink believes, comma-separated. See [Behind a reverse proxy](authentication.md#behind-a-reverse-proxy) |
| `INK_SESSION_DAYS` | `30` | How long a sign-in lasts at most, from 1 to 365 days. One unused for 14 days ends sooner |
| `INK_ADMIN_USERNAME` | empty | With `local`, creates this admin on the first start, when there are no accounts. Setting it alone implies `INK_AUTH=local` |
| `INK_ADMIN_PASSWORD` | empty | That admin's password: 12 characters or more. Only read while there are no accounts |
| `INK_OIDC_ISSUER` | empty | With `oidc`: the provider's issuer, written exactly as the provider shows it, trailing slash included |
| `INK_OIDC_CLIENT_ID` | empty | With `oidc`: the client ID of Ink's application at the provider |
| `INK_OIDC_CLIENT_SECRET` | empty | With `oidc`: its client secret |
| `INK_OIDC_ACCESS_GROUP` | empty | Only members of this group can use Ink. Empty: anyone the provider signs in |
| `INK_OIDC_ADMIN_GROUP` | empty | Members of this group are Ink's admins, checked at each sign-in. Empty: the first person to sign in is the admin, and admins set the others in Ink |
| `INK_OIDC_GROUPS_CLAIM` | `groups` | The claim that lists a person's groups, in the ID token or the userinfo answer |
| `INK_OIDC_SCOPES` | `profile email` | Scopes asked for besides `openid`, separated by spaces or commas |
| `INK_OIDC_LABEL` | `SSO` | The provider's name on Ink's buttons, as in "Sign in with SSO" |

Ink checks these when it starts and stops with a message naming what is wrong, such as `INK_AUTH=oidc` without an issuer.

## Tests

| Variable | Default | What it is |
|---|---|---|
| `INK_TEST_DATABASE_URL` | `postgres://ink:ink@localhost:5433/ink?sslmode=disable` in the Makefile | The database the Postgres tests use. Each test works in a schema of its own and drops it afterwards, so your notes are not touched. Without it, `go test ./...` skips those tests |
