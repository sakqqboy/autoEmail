# Changelog

## 0.2.21 — Local, 6 November 2026

Separates TCF and IAPF connection readiness and collection. Adds completed manual device check results and the exact private IAPF monitoring endpoint. Windows Local 0.6.49 displays Checking and per-device outcomes; grouped NAS checks both IPs. Schema remains 44; Production is unchanged.

## 0.2.20 — Local, 6 November 2026

Adds the verified private IAPF HIP reader, per-office raw history and latest-scan metadata. PostgreSQL 43–44 allow IAPF and preserve unassigned HIP events; TCF stays unchanged. Windows only; Production remains undeployed.

All notable changes to TCF ASSET. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed

- **THAI DATA password resets are ready to use.** Random and manual resets clear the next-sign-in password-change flag for @tokyoconsultingfirmthailand.com. Failed policy updates preserve the password handover with a warning. New-mailbox creation retains its existing policy. Local Windows 0.6.31 / API 0.2.9, schema 30; not yet deployed.
- **Shared workspace for the 50-person rollout.** Employee Directory, personal Home data, durable one-at-a-time mail jobs and workforce arrival scores now live in central PostgreSQL. TCF Connect reads an IT-installed HTTPS API address, imports each person's existing Home data on first use, and keeps the old local stores as a rollout fallback. Migrations 019–020; API 0.2.0; TCF Connect 0.6.0. See `docs/CENTRAL-DEPLOYMENT.md`.
- **A central mail interruption is never retried automatically.** An item that was sending when the API stopped becomes Failed with an instruction to review it. The deliberate Send again action is recorded separately and may resend an identical PDF.
- **Email for New Employee is now HR-owned from start to finish.** The program moved from IT to HR; only HR (plus the SYS_ADMIN break-glass path) may enter, check and create mailboxes. The provider credential remains one-call only and neither it nor generated passwords are stored.

### Added

- **Email for New Employee.** A department asks for a mailbox for somebody who has just joined; IT checks the request and opens the mailboxes, one person at a time, each with its own one-time password. Migration 014, twelve endpoints under `/email-provisioning`, a provider for the THAI DATA shared-email API with an operator-pasted token (or an official key by configuration), a dry run that creates nothing, per-person outcomes that survive one person's failure, a run that stops safely on an expired token and resumes where it left off, and a note back to the requester. No password is stored anywhere: it is handed over once and forgotten. 26 unit tests, 19 integration tests. See `docs/EMAIL-PROVISIONING.md`.
- **Phase 10 — reports and exports.** Six role-scoped reports read from the ledger, counts and cross-department requisitions; on-screen filters and tables in TCF Connect; complete Excel and UTF-8 CSV exports from the API; Thai-safe PDF through Chromium; and an audit record for every file. See `docs/REPORTS.md`.
- **Phase 9 — monthly counts.** FREEZE or SNAPSHOT counts, blind sheets, append-only recount history, review reasons, tracked pieces named one by one, approval through one atomic stock adjustment, closing accuracy and period locks. TCF Connect gained the complete Counts screen. See `docs/COUNTS.md`.
- **Phase 8 — requisitions and approvals.** A request from one department to another, with the owning department's decision always required and the asker's own head optional by setting; approving less than was asked for; handing over in parts against the request through one ISSUE document; confirming receipt; and a catalogue that shows another store only what it shares. The dashboard's waiting figures are real. 25 new integration tests. See `docs/REQUISITIONS.md`.
- **Phase 7 — stock and the ledger.** Receive, issue, transfer, return, adjust and write off, each with its own approval path; balances, the per-item stock card, reversal by mirror document, tracked pieces followed one by one, and `Idempotency-Key` on everything that moves stock. TCF Connect gained the Dashboard, My store and Documents screens. 27 new integration tests over HTTP, including two people racing for the last of the stock, the same posting sent twice, and eight documents numbered at once. See `docs/STOCK.md`.
- **Phase 6 — master data.** 31 endpoints for departments, TCG name mappings, stores, places, categories, units, items (with their units, barcodes and per-store reorder points), people, roles and settings; every write in one audited transaction, every refusal a sentence with the field that caused it. TCF Connect's Settings screen manages all of it, behind a main-process allowlist of the calls the program may make. 37 new integration tests, 29 new client tests. See `docs/MASTER-DATA.md`.
- **Phase 5 — foundation.** The API runs: Express 5 on `127.0.0.1:9060` with `/health`, `/version` and `/auth/me`, tokens verified with TCG Workspace and cached for at most ten minutes, the first administrator (TH5002) granted on first sign-in, structured logging that redacts tokens, the contract's error envelope over SQLSTATE TA001–TA020, and a rate limit. TCF Connect 0.5.0 opens `<Department> ASSET` from every department page, reaches the server through the main process and shows who you are on it. 88 integration tests, 44 unit tests, 502 contract tests. See `docs/FOUNDATION.md`.
- Phase 4 revision: every department gets its own program, named "<Department> ASSET" (IT ASSET, HR ASSET, Accounting ASSET, Legal ASSET, M&A ASSET), pinned on its department page; people from other departments see only Request and My requests there. One artwork for all of them with the department's name on its plate, drawn in SVG, with 4K masters in `design/art/`.
- Phase 4: every screen designed in the style of TCF Connect's HOME, as a clickable prototype (`design/prototype.html`) that loads TCF Connect's own stylesheets, fonts and artwork; all states (loading, empty, error, no permission, offline, outdated, saving, frozen) and all five roles; 29 screenshots in `docs/ui/`; `docs/UI.md`.
- Phase 3: the API contract in `openapi.yaml` (104 operations), `docs/API.md` and a rendered `docs/api.html`. Contract tests validate every example against its schema and check that stock-moving actions are idempotent and document changes versioned.
- Migration 010: a line's tracked pieces may be named until the document moves stock, so an approved adjustment that finds an asset can tag it.
- Phase 1: architecture (`docs/ARCHITECTURE.md`), approved 2026-09-19.
- Phase 2: PostgreSQL schema in nine migrations — organization and roles, master data, stock documents and the ledger, requisitions, monthly counts, the rules the database enforces itself, audit log and system tables, reference data, and the API role's privileges.
- A migration runner that applies each migration once and refuses to start if an applied one was edited.
- A private local PostgreSQL cluster for development (`npm run db:init`), needing no existing password.
- 69 integration tests against real PostgreSQL, including two connections racing for the last piece, duplicate postings, fifty simultaneous document numbers, and a count opening while stock is moving.
- `docs/DATABASE.md` and a data dictionary generated from the live schema.
