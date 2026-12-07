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

## Who can reach it

**Ink has no accounts yet.** Anyone who can open its address can read, change and delete every note. So:

- Ink answers only on `127.0.0.1` unless you set `INK_BIND`. The bundled database only answers on `127.0.0.1`.
- On a server, do not publish the port to the internet as it is. Put Ink behind something that asks for a password first, such as a reverse proxy with authentication, or reach it only through a private network such as a VPN.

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

Your notes are rows in Postgres. With the bundled database, a backup is one file:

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

## Updating

```bash
docker compose pull
docker compose up -d
```

Ink updates its tables by itself when it starts. Make a backup first. To go back, set `INK_IMAGE` to the version you had (`ghcr.io/thrashy190/ink:0.2.0`) and restore the backup you made before updating; a newer Ink may have changed the tables in ways an older one does not read. The [releases](https://github.com/Thrashy190/ink/releases) say what changed in each version.
