# Running Ink on a server

Ink is one container with the server and the web app, plus Postgres. `docker compose up -d --build` starts both; the notes live in the `db-data` volume.

## Who can reach it

**Ink has no accounts yet.** Anyone who can open its address can read, change and delete every note. So:

- On your own computer, the defaults are enough. The database only answers on `127.0.0.1`.
- On a server, do not publish the port to the internet as it is. Put Ink behind something that asks for a password first, such as a reverse proxy with authentication, or reach it only through a private network such as a VPN.

## Backups

Your notes are rows in Postgres. A backup is one file:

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

If you changed `POSTGRES_USER` or `POSTGRES_DB`, use your values instead of `ink`.

## Updating

```bash
git pull
docker compose up -d --build
```

Ink updates its tables by itself when it starts. Make a backup first.
