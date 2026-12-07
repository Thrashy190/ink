# Contributing

Thanks for helping. A few things make it quick.

## Set up

```bash
make run        # Postgres in Docker, then Ink on http://127.0.0.1:8080
make web-dev    # the web app with hot reload on http://localhost:5173, using the Ink from make run
make check      # gofmt, go vet, the Go tests, TypeScript, the web tests and build
make vuln       # known vulnerabilities in the dependencies (needs the internet); CI runs it too
```

You need Go 1.27, Node 22 or later, and Docker with Compose v2 for the database. `make help` lists every command.

The Go tests that need Postgres use the database `make db` starts, each in a schema of its own that is dropped afterwards, so they do not touch your notes. `make test` starts the database for you.

## Guidelines

- **Code, comments, commit messages, docs and the interface are in English.**
- **Tests must pass offline.** Never call an outside service from a test.
- **Do not commit secrets or personal data.** `.env` is git-ignored.
- **A bug fix comes with a test** that names the real case it came from.
- **Update the docs in the same change** as the behaviour they describe.
- **Keep the web app light.** React, TypeScript, zustand, react-query and Tailwind; no UI kits. Let React escape text: never use `dangerouslySetInnerHTML`.
- **Days are local dates.** Use `lib/dates.ts` (`today()`, `addDays()`…); `new Date().toISOString()` gives the UTC date, which is tomorrow for part of the evening in the Americas.
- **Colours go through the tokens** in `web/src/styles.css`, and classes several components share live in `web/src/lib/ui.ts`.
- Keep changes small and say *why* in the description, not only what.

## Commit messages and releases

Releases are automatic. When a push to `main` passes CI, [semantic-release](https://semantic-release.gitbook.io) reads the commit messages since the last tag, decides the version, tags it and publishes a GitHub release with the notes. So the first word of a commit message matters:

| Commit message | Means | `v1.2.3` becomes |
|---|---|---|
| `fix: keep the cursor in place when a note is renamed` | a bug fixed | `v1.2.4` |
| `feat: show tasks for today` | something new | `v1.3.0` |
| a footer `BREAKING CHANGE: ...`, or `feat!:` | people must change something when updating | `v2.0.0` |
| `docs:`, `test:`, `refactor:`, `ci:`, `chore:` | nothing changes for people | no release |

Write what changes for the person using Ink: the message becomes the release notes. One change per commit.

Each release also publishes the Docker image to `ghcr.io/thrashy190/ink` (`.github/workflows/image.yml`). Ink is still in `0.x`, where a `feat:` raises the middle number (`v0.3.0` becomes `v0.4.0`); a breaking change would make `v1.0.0`, so mark one only when that is the plan.

## Where things are

See [docs/architecture.md](docs/architecture.md) for the code map.

## Reporting a security problem

Please do not open a public issue. See [SECURITY.md](SECURITY.md).

## Code of conduct

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).
