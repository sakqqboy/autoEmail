# TCF ASSET

Department inventory for Tokyo Consulting Firm (Thailand): each department keeps its own store, other departments request from it with the owner's approval, and every store is counted monthly. The screens become a tool inside TCF Connect (`../app`); this folder holds the API that sits behind them.

Status: **Phase 10 (reports and exports) done, 2026-09-21.** Six ledger-backed reports open on screen and export to Excel, CSV or Thai-safe PDF with role-scoped data and an audit record. See `docs/REPORTS.md`, `docs/COUNTS.md`, `docs/REQUISITIONS.md`, `docs/STOCK.md`, `docs/MASTER-DATA.md` and `docs/FOUNDATION.md` for what works and how it was checked.

**Email for New Employee**, added 2026-09-23, is another thing here that is not about stock: HR enters a new joiner, checks the address and opens the mailbox against the selected company mail provider. See `docs/EMAIL-PROVISIONING.md`.

**App control** lets IT turn TCF Connect program entrances on or off across workstations. See `docs/APP-CONTROL.md`.

**Configuration Reminders** is IT's shared expiry calendar. A reminder is
written once, appears in every IT employee's My Task calendar, and lights the
notification bell on its reminder date. See `docs/CONFIGURATION-REMINDERS.md`.

**Network Monitor** keeps IT's private-LAN device inventory, configuration notes,
shared Ping/TCP results and connection incidents. Opt-in IT desktops probe inside
the office LAN; the API coordinates leases. See `../app/docs/NETWORK-MONITOR.md`.

## Run it

**Every day:** double-click **TCF ASSET server** on the Desktop (`Start TCF ASSET server.bat`). It starts the local database and the API on `http://127.0.0.1:9060`, and keeps its window open. Then open TCF Connect and sign in as usual.

**First time on a machine.** Needs Node.js 24 and the PostgreSQL 17 binaries (`C:\Program Files\PostgreSQL\17\bin`, or set `PG_BIN`). No administrator rights and no existing database password are needed.

```
cd api
npm install
npm run db:init      # a private PostgreSQL cluster on 127.0.0.1:5440, passwords generated into .env.local
npm run db:migrate   # build the schema in the dev database
npm start            # the API on 127.0.0.1:9060 (npm run dev restarts it on every change)
npm test             # rebuild the test database, run every test, and check openapi.yaml
```

After a reboot the database needs `npm run db:start`, which the Desktop launcher does for you.

## Layout

```
Start TCF ASSET server.bat  what the Desktop shortcut runs
api/
  src/config.ts              every setting, read and checked once
  src/app.ts  src/main.ts    the Express application / starting and stopping it
  src/auth/                  TCG Workspace verification, users, roles, the gate
  src/common/                errors, the envelope, logging, rate limit, paging, validation, sorting
  src/modules/system/        /health, /version, /auth/me
  src/modules/master/        departments, stores, places, categories, units, items, barcodes
  src/modules/stock/         documents, the ledger, balances, the stock card, idempotency
  src/modules/requisition/   requests, both approval steps, issuing against them, the catalogue
  src/modules/dashboard/     the one answer that needs both of those
  src/modules/report/        six reports, historical ledger queries and Excel/CSV export
  src/modules/provisioning/  mailboxes for new employees: the request, IT's review, the mail provider
  src/modules/admin/         people, roles, directory refresh, settings
  src/db/pool.ts             the pool, and the transaction the audit triggers need
  src/db/migrate.ts          applies migrations; refuses edited ones
  src/db/migrations/         001–015, the whole schema and its rules
  scripts/local-db.ts        the development database cluster
  scripts/db-dictionary.ts   regenerates docs/DATABASE-dictionary.md
  test/integration/          tests against real PostgreSQL, incl. concurrency, the server, master data, stock, requisitions and mailbox requests
  test/unit/                 the pieces that need no database
  test/contract/             checks every example and promise in openapi.yaml
docs/
  ARCHITECTURE.md            Phase 1, approved 2026-09-19
  DATABASE.md                Phase 2, approved 2026-09-19: design, rules, error codes, backups
  DATABASE-dictionary.md     generated — do not edit
  API.md                     Phase 3, approved 2026-09-19: conventions, state machines, permissions
  UI.md                      Phase 4, approved 2026-09-20: the design, screen by screen, and its states
  FOUNDATION.md              Phase 5: what runs now, how to start it, and how it was checked
  MASTER-DATA.md             Phase 6: the Settings screen, the rules it enforces, and their messages
  STOCK.md                   Phase 7: moving stock, what is refused, and the races that were tested
  REQUISITIONS.md            Phase 8: the approval paths, who sees what, and why approving reserves nothing
  COUNTS.md                  Phase 9: monthly counting, adjustment and period locks
  REPORTS.md                 Phase 10: six reports, permissions and Excel/CSV/PDF export
  EMAIL-PROVISIONING.md      Email for New Employee: who may create a mailbox, where the token comes from, and why no password is kept
  CONFIGURATION-REMINDERS.md Shared IT configuration-expiry notifications and calendar work
  ui/                        screenshots of the prototype (design/capture.cjs)
  api.html                   openapi.yaml rendered — regenerate, do not edit
design/
  TCF-Asset-prototype.html   the prototype as one file — what to open and send (generated)
  build-standalone.mjs       regenerates it; run after every design change
  prototype.html             the working prototype; loads TCF Connect's own CSS, fonts and art
  prototype.css / .js        what HOME does not have / the screens and their states
  data.js, icons.js          sample data; icons generated from the app's lucide (build-icons.mjs)
  asset-art.js               the <Department> ASSET artwork, drawn in SVG with the department on its plate
  render-art.mjs, art/       4K masters of it (3840 x 3840, transparent)
  capture.cjs                screenshots into docs/ui
openapi.yaml                 the API contract (OpenAPI 3.1)
redocly.yaml                 lint configuration for it
```

`.env.local` and `api/.local/` hold the local database and its passwords. They are git-ignored; never copy them anywhere.
