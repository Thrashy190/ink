# Security

## Reporting a vulnerability

Please do not open a public issue. Use [Report a vulnerability](https://github.com/Thrashy190/ink/security/advisories/new), which only the maintainer can see. Say what an attacker could do and how to reproduce it.

This is a project maintained in spare time, so an answer can take some days. There is no bug bounty.

## What Ink protects, and what it does not

Everyone needs an account to use Ink, with a password kept by Ink or through an OpenID Connect provider ([docs/authentication.md](docs/authentication.md)). Worth reporting, among others: reading or changing anything without a session, signing in as someone else, getting admin rights without being given them, getting a signed-in browser to change something from another site, and finding out passwords or tokens from what Ink stores or logs.

What Ink does not protect against:

- **People with an account seeing each other's notes.** For now every account sees and edits the same notes.
- **Someone who controls the server or the database.** They can read every note; the database keeps passwords and tokens only as hashes, but an SSO client secret set on the setup screen is stored as it is.
- **Traffic without HTTPS.** Ink does not do TLS itself: put it behind a reverse proxy with HTTPS before others reach it ([docs/deployment.md](docs/deployment.md)).
- **Whoever reads the setup code from the log before the setup is done.**

## Supported versions

Only the [latest release](https://github.com/Thrashy190/ink/releases/latest) gets fixes.
