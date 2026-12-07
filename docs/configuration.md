# Configuration

Ink reads its settings from environment variables. With Docker Compose, put them in a `.env` file next to `docker-compose.yml` (`cp .env.example .env`); variables set in your shell win over `.env`.

## Docker Compose

These are read by `docker-compose.yml`. All of them are optional.

| Variable | Default | What it is |
|---|---|---|
| `INK_PORT` | `8080` | The port on your computer where Ink answers: <http://localhost:8080> |
| `INK_DB_PORT` | `5433` | The port on your computer where Postgres answers, for development and tests. Only `127.0.0.1` can reach it. 5433 leaves 5432 free for a Postgres you may already run |
| `POSTGRES_USER` | `ink` | The database user |
| `POSTGRES_PASSWORD` | `ink` | The database password. Change it before the first start if other people use your computer: the database keeps the password it was created with |
| `POSTGRES_DB` | `ink` | The database name |

## The ink server

These are read by `ink serve`. Docker Compose sets the first two for you.

| Variable | Default | What it is |
|---|---|---|
| `DATABASE_URL` | `postgres://ink:ink@localhost:5433/ink?sslmode=disable` | The Postgres connection string. Ink waits up to 30 seconds for the database when it starts, then creates its tables |
| `INK_ADDR` | `127.0.0.1:8080` | Where Ink listens. `127.0.0.1` keeps it to this computer; `:8080` listens on every network interface, as the Docker image does |
| `INK_SEED` | `true` | Adds a few welcome notes the first time Ink starts on an empty database. `false` starts with none. Deleting the welcome notes later does not bring them back |

## Tests

| Variable | Default | What it is |
|---|---|---|
| `INK_TEST_DATABASE_URL` | `postgres://ink:ink@localhost:5433/ink?sslmode=disable` in the Makefile | The database the Postgres tests use. Each test works in a schema of its own and drops it afterwards, so your notes are not touched. Without it, `go test ./...` skips those tests |
