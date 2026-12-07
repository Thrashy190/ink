# Running Ink on a server

Ink is one container with the server and the web app, and it keeps everything in Postgres. Each release publishes its image to `ghcr.io/thrashy190/ink` for `linux/amd64` and `linux/arm64`, so a server needs only `docker-compose.yml` and a `.env`, not the source:

```bash
mkdir ink && cd ink
curl -fsSLO https://raw.githubusercontent.com/Thrashy190/ink/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/Thrashy190/ink/main/.env.example -o .env
# edit .env: at least POSTGRES_PASSWORD, or DATABASE_URL for your own Postgres
docker compose up -d
```

With the `.env` as it comes, Compose also starts a Postgres for Ink alone, and the notes live in its `db-data` volume. [configuration.md](configuration.md) lists every setting.

Then open Ink: the first visit asks for the setup code it printed in its log (`docker compose logs ink | grep "setup code"`), and how people will sign in. To skip the setup screen, set it in `.env` instead. [authentication.md](authentication.md) explains both, and how to connect an SSO provider.

## Who can reach it

Everyone needs an account to use Ink, and nobody can sign themselves up: an admin adds people, or your SSO provider decides who gets in ([authentication.md](authentication.md)). Each person keeps their notes in vaults of their own and shares the ones they choose.

- Ink answers only on `127.0.0.1` unless you set `INK_BIND`. The bundled database only answers on `127.0.0.1`.
- Ink does not do TLS itself. To reach it from other machines, put it behind a reverse proxy with HTTPS and set `INK_PUBLIC_URL` to its `https://` address: the session cookie is then only ever sent over HTTPS. See [Behind a reverse proxy](authentication.md#behind-a-reverse-proxy).
- Until the setup is done, whoever reads the setup code from the log can set Ink up. Finish the setup before opening Ink to others, or set sign-in in `.env`.

## Using your own Postgres

Ink needs Postgres 15 or later, and stops with a message saying so on an older one. Give it a database of its own, owned by its user: Ink creates its tables and the `pg_trgm` extension the first time it starts, which the database's owner may do without being a superuser.

```sql
CREATE ROLE ink LOGIN PASSWORD 'a long random password';
CREATE DATABASE ink OWNER ink;
```

In `.env`, remove `COMPOSE_PROFILES=db` and point `DATABASE_URL` at it. The `POSTGRES_*` variables are then not used.

```bash
DATABASE_URL=postgres://ink:password@postgres.example.com:5432/ink?sslmode=require
```

Characters such as `@ : / ? #` in the password must be percent-encoded (`@` is `%40`). Use `sslmode=require` or stricter when the database is on another machine; `sslmode=disable` only makes sense on a private Docker network.

**A Postgres in another Compose project** is reached through its network. Find the network's name with `docker network ls`, then add a `docker-compose.override.yml` next to `docker-compose.yml`, which Compose reads by itself:

```yaml
services:
  ink:
    networks: [default, postgres]

networks:
  postgres:
    external: true
    name: shared-postgres_default   # the network your Postgres is on
```

and use the Postgres container's service name as the host: `DATABASE_URL=postgres://ink:password@postgres:5432/ink?sslmode=disable`.

## Backups

Your notes are rows in Postgres; attachments (images and PDFs) are files in the `ink-data` volume. Back up both, together.

With the bundled database, the notes are one file:

```bash
docker compose exec -T db pg_dump -U ink ink > ink-backup.sql
```

To restore it, start from an empty database:

```bash
docker compose stop ink
docker compose exec -T db dropdb -U ink ink
docker compose exec -T db createdb -U ink ink
docker compose exec -T db psql -q -U ink -d ink < ink-backup.sql
docker compose start ink
```

If you changed `POSTGRES_USER` or `POSTGRES_DB`, use your values instead of `ink`. With your own Postgres, back up its `ink` database the way you back up the rest of that server, for example `pg_dump "$DATABASE_URL" > ink-backup.sql`.

The attachments are a folder; `-a` keeps them owned by the user Ink runs as:

```bash
docker compose cp -a ink:/data ./ink-files               # back up
docker compose stop ink && docker compose cp -a ./ink-files/. ink:/data && docker compose start ink   # restore
```

A note that shows an attachment whose file is missing shows its name instead; nothing else breaks.

## Updating

```bash
docker compose pull
docker compose up -d
```

Ink updates its tables by itself when it starts. Make a backup first. To go back, set `INK_IMAGE` to the version you had (`ghcr.io/thrashy190/ink:0.2.0`) and restore the backup you made before updating; a newer Ink may have changed the tables in ways an older one does not read. The [releases](https://github.com/Thrashy190/ink/releases) say what changed in each version.
