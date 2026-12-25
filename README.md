# app-timetracking

Time tracking for [saman](https://github.com/usesaman/backend): estimate and book time on issues, see your own timesheet and a report per project (for
administrators of the project). Needs Saman 0.6.0 or newer.
It is an app with **its own server** (`runtime: http`), written without dependencies, and doubles as the reference for what
such an app can do.

| Piece | What it shows |
| --- | --- |
| `issuePanels` (`ui/panel.html`) | totals and bookings on every issue; book from the panel |
| `issueActions` (`ui/log.html`) | the "Log time" button, opens in a dialog and closes itself after a booking |
| `projectPages` (`ui/report.html`) | time per person and per issue for the project |
| `userPages` (`ui/sheet.html`) | your last 14 days |
| `bridge.app(...)` | the pages talk to `server/` through saman, as the person, signed |
| `bridge.api(...)` | with "comment on the issue" ticked, a comment is written as the person (scopes `read:comment`, `write:comment`) |
| `events` | `issue.created` / `issue.updated` give the server the titles for the reports |
| `endpoints` | `POST /api/v1/apps/<id>/hooks/import` takes bookings from another system, signed by that system with `IMPORT_SECRET` |

## Who sees what

The server never takes the issue or the board from the page. saman checks the person's rights and says in `context` of
the signed call where they are and whether they may write or administer: readers see the bookings, members book,
change estimates and delete their own bookings, administrators also delete others' and see the report.

## Take over the time tracking built into Saman

```sh
psql "$SAMAN_DATABASE_URL" -qtA -f scripts/export-saman.sql > saman-time.json
DATA_DIR=./data node scripts/import-saman.mjs saman-time.json   # with the server stopped
```

With Docker Compose the export is
`docker compose exec -T db psql -U saman -d saman -qtA < scripts/export-saman.sql > saman-time.json`.
Running the import again adds nothing twice. It does not change anything in Saman.

## Run the server

```sh
IMPORT_SECRET="$(openssl rand -hex 16)" SAMAN_URL=https://saman.example.com \
DATA_DIR=./data PORT=8787 node server/index.mjs
```

* `SAMAN_URL` limits the first `installed` call to your instance. Without it the first caller that signs with its own secret wins.
* Data is kept in `DATA_DIR/data.json`. Put the server behind https: saman only talks to `https` addresses (an administrator can
  allow a private address per app, and the instance needs `SAMAN_EXTENSIONS_ALLOW_HTTP` for plain http while you try it).

## Install it

1. Build and sign a repository. The signing key is yours and never goes into git (`*.pem` is ignored):
   ```sh
   openssl genpkey -algorithm ed25519 -out timetracking.pem
   cp repository.config.example.json repository.config.json   # put the public key in (see the SDK docs, signing.md)
   npm install && SAMAN_EXT_SIGNING_KEY_FILE=timetracking.pem npm run build && npm run verify
   ```
   The build needs the schemas of `extension-sdk` next to this folder (or `SAMAN_EXT_SCHEMAS`).
2. Serve the folder (`repository.json` and `releases/`) over https and add its address under *Administration → Repositories*.
3. *Administration → Apps*: install "Time tracking", approve the scopes, then *Settings*: enter the address of the server and
   *Connect*. saman sends the signing secret once; from then on every call is signed with it.

## How the server trusts saman

Every request carries `X-Saman-Install`, `X-Saman-Timestamp` and `X-Saman-Signature` (`sha256=` HMAC of `"<timestamp>.<body>"`).
`server/signature.mjs` checks the signature in constant time and refuses anything older than five minutes. The import endpoint
is different: saman passes the outside caller's headers on, and the server checks `X-Webhook-Signature` itself.

## Test

```sh
npm test
```

Starts the server on a random port and covers connecting, signatures, bookings, ownership, reports and the import endpoint.
Secrets are generated for each run.
