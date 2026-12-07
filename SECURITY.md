# Security

## Reporting a vulnerability

Please do not open a public issue. Use [Report a vulnerability](https://github.com/Thrashy190/ink/security/advisories/new), which only the maintainer can see. Say what an attacker could do and how to reproduce it.

This is a project maintained in spare time, so an answer can take some days. There is no bug bounty.

## What Ink protects, and what it does not

Everyone needs an account to use Ink, with a password kept by Ink or through an OpenID Connect provider ([docs/authentication.md](docs/authentication.md)). Worth reporting, among others: reading or changing anything without a session, signing in as someone else, getting admin rights without being given them, reading or changing a vault you are not a member of (or more than your role there allows), reaching more of a vault than was shared with you as a guest (other notes, the folders above what was shared, who else is in it), seeing someone else's tasks, events or boards, getting a signed-in browser to change something from another site, getting Ink to serve an attachment as something other than the image or PDF it checked, reaching a file outside the data directory, and finding out passwords or tokens from what Ink stores or logs.

What Ink does not protect against:

- **What the members of a vault do with it.** A vault's editors can change or delete any note in it; there is no history of versions yet.
- **Knowing who else has an account.** Anyone signed in can list the accounts (username and name), to choose who to share a vault with. An admin manages accounts but sees only the vaults they are a member of.
- **Someone who controls the server or the database.** They can read every note; the database keeps passwords and tokens only as hashes, but an SSO client secret set on the setup screen is stored as it is.
- **Traffic without HTTPS.** Ink does not do TLS itself: put it behind a reverse proxy with HTTPS before others reach it ([docs/deployment.md](docs/deployment.md)).
- **Whoever reads the setup code from the log before the setup is done.**

## Supported versions

Only the [latest release](https://github.com/Thrashy190/ink/releases/latest) gets fixes.
