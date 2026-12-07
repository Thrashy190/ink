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

These are read by `ink serve`. The Docker image sets `INK_ADDR`, and Docker Compose sets `DATABASE_URL` and `INK_SEED`.

| Variable | Default | What it is |
|---|---|---|
| `DATABASE_URL` | `postgres://ink:ink@localhost:5433/ink?sslmode=disable` | The Postgres connection string. Ink waits up to 30 seconds for the database when it starts, then creates its tables |
| `INK_ADDR` | `127.0.0.1:8080` | Where Ink listens. `127.0.0.1` keeps it to this computer; `:8080` listens on every network interface, as the Docker image does |
| `INK_SEED` | `true` | Adds a few welcome notes the first time Ink starts on an empty database. `false` starts with none. Deleting the welcome notes later does not bring them back |

## Tests

| Variable | Default | What it is |
|---|---|---|
| `INK_TEST_DATABASE_URL` | `postgres://ink:ink@localhost:5433/ink?sslmode=disable` in the Makefile | The database the Postgres tests use. Each test works in a schema of its own and drops it afterwards, so your notes are not touched. Without it, `go test ./...` skips those tests |
