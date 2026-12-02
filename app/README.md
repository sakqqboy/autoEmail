Production 0.6.30 (25 Oct 2026): The signed automatic Windows update is live and verified at https://kpconnext.com/api/v1/client-updates/. API remains 0.2.8 / schema 30; its deployed source matches the tested local API. My Sign in has been extracted to the independent ByPass project at ../..\ByPass. TCF Connect no longer starts its vault or browser bridge and no longer bundles the extension. Existing SQLite migrations and encrypted vault data are retained for safe import in ByPass. ByPass remains a separate local installation. Future changes stay local until another explicit deploy instruction.

# Attendance Mail Sender

A Windows desktop utility for HR at Tokyo Consulting Firm (Thailand). It reads an
employee list, matches each employee to their attendance PDF by employee ID, and
sends the report to them by email — one message at a time, through the company
mail server.

There is no database. Everything lives in memory for as long as the window is
open, which is deliberate.

## Status

**Complete.** All thirteen phases built and verified.

| Phase | Scope | State |
| --- | --- | --- |
| 1 | Requirements and architecture | Approved — see `../docs/phase-1-architecture.html` |
| 2 | UX/UI design | Approved — artboards in `../design/` |
| 3 | Shell, navigation, theme, components, file selection, state | **Done** |
| 4 | Employee list import (.xlsx / .csv) | **Done** |
| 5 | PDF scanning and the matching engine | **Done** |
| 6 | XML template, subject and message body | **Done** |
| 7 | SMTP engine, settings, connection check | **Done** — needs the mailbox password, entered in Settings |
| 8 | Sending control: the run, progress, duplicate prevention | **Done** |
| 9 | Failed-email list with per-row send | **Done** |
| 10 | Reporting: summary and optional .xlsx / .csv export | **Done** |
| 11 | Test suite | **Done** — 142 tests |
| 12 | UI polish | **Done** |
| 13 | Windows installer | **Done** — `release/` |

The application sends, given a mail-server password entered in Settings. It has
not yet sent through the real company server — every send so far has been
against a local test server, because that needs a password nobody should paste
into a transcript.

Installation instructions for the HR operator are in Thai, at
`../docs/การติดตั้ง.md`.

## Running it

```bash
npm install     # first time only
npm run dev     # development, with hot reload
```

Other commands:

```bash
npm run typecheck   # main, preload and renderer
npm test            # unit tests (vitest)
npm run build       # typecheck, then bundle into out/
npm run dev:web     # the interface alone, in a browser tab (see below)
npm run smoke       # boot the built UI, assert it rendered, write out/smoke.png
npm run smoke:ui employee-list   # render one screen with stand-in data and screenshot it
SMOKE_PDF_FOLDER=<folder> npm run smoke:ui match   # run the real matcher and screenshot the result
npm run smoke:smtp  # a throwaway SMTP server on 127.0.0.1:2525, for testing a run
npm run smoke:run <pdf-folder>   # drive a whole run against it — nothing leaves the machine
npm run package     # Windows installer into release/
```

### Looking at a screen in a VS Code tab

```bash
npm run dev:web
```

Then in VS Code: **Ctrl+Shift+P → "Simple Browser: Show"** → `http://127.0.0.1:5199`.
The tab can be dragged to the side, and edits to a screen appear immediately.

This is a **preview of the interface only**. There is no Electron process behind
it, so `window.api` is replaced by a stand-in (`src/renderer/src/dev/browserApi.ts`)
that answers with sample data: the file dialogs return a made-up path, matching
returns a fixed set covering every status, and no mail server is contacted. A
gold bar across the bottom says so, so a screenshot of it is never mistaken for
the real thing.

Anything involving real files or real email has to be tried in the real
application. The stand-in is guarded by `import.meta.env.DEV` and is dropped
from a production build entirely.

> **If Electron starts as plain Node.** Some shells export
> `ELECTRON_RUN_AS_NODE=1`, which makes the `electron` binary run your script
> as an ordinary Node process — `app` comes back undefined and nothing opens.
> Unset it for the command: `env -u ELECTRON_RUN_AS_NODE npm run dev`.

## How it is put together

```
src/
├─ main/         Electron main process — the only code with file or network access
│  ├─ ipc/       one handler per channel, thin
│  └─ config/    settings file + encrypted secrets
├─ preload/      the single typed bridge the renderer is given
├─ core/         pure business logic, no Electron imports
│  ├─ employees/ .xlsx / .csv import and validation
│  ├─ pdf/       file-name parsing and folder scanning
│  ├─ matching/  the matching engine
│  ├─ template/  the eM Client signature, and composing the message
│  └─ email/     the sending loop and the error wording
├─ shared/       vocabulary both sides agree on: domain types, the seven steps,
│                and the Thai month / Buddhist Era conversion, which main needs
│                for the subject line and the renderer needs to show it first
└─ renderer/     React UI
   └─ src/
      ├─ screens/     one per screen
      ├─ components/  Button, Card, StatCard, StatusBadge, ProgressBar, AppShell
      ├─ theme/       design tokens and bundled fonts
      └─ state/       session store (zustand)
```

Two rules hold the structure together:

**The renderer has no Node access.** `contextIsolation` on, `nodeIntegration`
off, `sandbox` on, and a Content-Security-Policy that permits nothing off-origin.
Everything that touches a file or the network happens in the main process behind
a named IPC channel.

**`core/` imports nothing from Electron.** That is what lets the matching engine
and, later, the email engine be tested with `vitest` alone — no window, no
network, no Electron process.

## Design

The interface follows the Phase 2 artboards. Dark navy carries the chrome; gold
is spent in exactly two places — the step you are on, and the buttons that put
email on the wire. Every status is stated in words and an icon, never colour
alone.

Type is IBM Plex Sans, IBM Plex Sans Thai and IBM Plex Mono, bundled rather than
fetched, because the subject line and message body are Thai and the machine may
have no internet access. Only the latin and thai subsets at the weights actually
used are included.

All values live in `src/renderer/src/theme/tokens.css`. Nothing hard-codes a
colour.

## Configuration and credentials

Settings are written to `%APPDATA%/Attendance Mail Sender/settings.json` — the
operator's own Windows profile, never the project folder.

The mail-server password is the one value that is not plain text: it is encrypted
with Electron's `safeStorage`, backed by Windows DPAPI and tied to the signed-in
Windows account. Only the ciphertext reaches disk. No credential is hard-coded
anywhere in this repository.

## Handling of source files

Attendance PDFs are opened read-only. They are never renamed, moved, modified or
deleted, and no copy is kept after the window closes. Only files sitting directly
in the chosen folder are read — subfolders are ignored, so an `archive/` folder
cannot produce a duplicate match.

## Matching

The rule, as specified on 2026-08-22: take the **ID column** from the employee
list, and take the files whose **name starts with that ID**. Nothing else
decides which file belongs to whom.

```
list ID   TH1226
file      TH1226_Suda_Wanyee_(s6URK4) 2026-07-20-2026-08-21.pdf
          ^^^^^^ starts with the ID -> matched
```

One thing is added on top of the plain prefix test: the character after the ID
must not be another letter or digit. Without that boundary, `TH1` would claim
`TH1226`, `TH1065`, `TH1180` and every other ID beginning with those
characters — which means sending one person's attendance record to somebody
else. A test locks that behaviour down.

File names are **not** parsed into fields. An earlier version demanded exactly
four underscore-separated parts and failed on every real file, because the real
generator puts a space before the period and brackets around the nickname.
Only two things are read now: the leading ID, and the period on the end.

Anything the matcher is not certain about refuses rather than guesses:

| Situation | Result |
| --- | --- |
| One file starts with the ID, and its name agrees | `READY` — the only sendable status |
| Two files start with the same ID | `DUPLICATE_PDF` — no file is chosen |
| The file name clearly names somebody else | `NAME_MISMATCH` — blocked |
| A file starts with the ID but has no readable period | `INVALID_PDF_FILENAME`, naming the file |
| Nothing starts with the ID | `MISSING_PDF` |

The name check can only ever **reject**. It looks for the employee's first and
last name inside the part of the file name between the ID and the period,
ignoring separators entirely, so `Suda_Wanyee`, `Suda Wanyee` and `SUDA-WANYEE`
all agree. A file carrying no name at all is left alone — absence of evidence
is not evidence of a mismatch.

## The reporting month

The month named in the subject line comes from the **end** of the attendance
period, and the year is that date's year plus 543:

```
2026-07-21 → 2026-08-20   becomes   สิงหาคม 2569
2026-07-20 → 2026-08-21   becomes   สิงหาคม 2569
2026-12-21 → 2027-01-20   becomes   มกราคม 2570
```

The two dates are read by position, not by counting hyphens: the first ten
characters are the start and the last ten the end. So `2026-07-20-2026-08-21`
is 20 July to 21 August, and `2026-07-21-2026-08-20` is 21 July to 20 August.

Both examples came from the client on 2026-08-21. Note that the original written
brief said the opposite — the first period as กรกฎาคม 2569, and explicitly not
from the end date. The later instruction supersedes it. `REPORTING_ANCHOR` in
`src/shared/thai.ts` is the single line that decides this, and the tests state
both readings.

## The email template

The file supplied as an "XML email template" is not one. It is an **eM Client
settings export** holding a *signature*: the whole email sits HTML-escaped
inside a single `<content>` element, there are no placeholders anywhere in it,
and it carries no subject.

So the application does two things with it:

1. **Extracts** the HTML and un-escapes it.
2. **Injects** one line into the body area the signature deliberately leaves
   blank — the area fenced by the `▼▼▼` / `▲▲▲` marker comments, where a person
   would otherwise type in eM Client.

That line is the heading naming the month, and nothing else follows it:

```
บันทึกเวลาเข้า - ออกงานประจำเดือนสิงหาคม 2569
```

The subject is generated separately, because the template has none:

```
บันทึกเวลา เข้า-ออก งาน สิงหาคม 2569
```

Both are format strings in `src/shared/thai.ts`, so the wording can change
without touching the email engine.

If the marker comments are ever missing — someone regenerates the signature
from a modified `generate.py` — composing fails loudly rather than sending an
email with a silently empty body.

### Senders

Three people can send: Lalmisa Phacharahemwong, Janissata Siangpho and Surasak
Nakngam. None of the signature files carries an email address — they show phone
numbers only — so `templates/profiles.json` pairs each file with the address it
sends from. Lalmisa is the default, and the sender is chosen on the review
screen or in Settings before sending. Nothing in that file is a credential.

**There are no roles.** The application has no accounts, no permissions and no
privilege levels, so everyone listed can do exactly the same things. Adding
somebody adds a sender and nothing else.

Signatures are produced by `../template/generate.py`, which is the file to edit
when a sender is added or a number changes — never the XML by hand. A person
with no mobile number supplied simply has no mobile line, rather than an icon
with a blank after it.

## Sending

`core/email/send.ts` holds the run. Exactly one message is in flight at any
moment, and that is not enforced by a queue or a semaphore — it is true because
the loop is a plain `for` with an `await` in it and there is nothing in the file
capable of overlapping. No `Promise.all`, no worker count, no pool. Nodemailer
is deliberately created without pooling for the same reason.

A test proves it rather than trusting the reading: the fake transport records
when each send starts and ends, and asserts the maximum number in flight is one.

The rest of the behaviour the brief asks for:

- a failure is recorded and the run **continues** to the next employee
- nothing is **ever retried automatically**
- the attachment is re-checked for existence and readability **immediately
  before** each send, because files move between the scan and the run
- stopping takes effect **between** messages; one already in flight is never
  abandoned
- a row that is not `READY` is refused even if it somehow reaches the queue

### Error wording

Every failure passes through `core/email/errors.ts`, which maps Node and SMTP
codes to a sentence the operator can act on, keeping the raw text for the
"Technical details" disclosure. `ECONNRESET` becomes "Could not reach the email
server"; `535` becomes "The email server rejected the sign-in". A test asserts
no raw error code ever reaches the message a person reads.

## Credentials

The mail-server password goes renderer → main and never comes back. It is
encrypted with Electron's `safeStorage` — Windows DPAPI, tied to the signed-in
account — and only the ciphertext reaches disk. The settings screen learns
whether a password is stored, never what it is.

**Check connection** opens a connection, signs in, and hangs up. No message is
created and nothing reaches a recipient; it is a reachability check, not the
"test email" feature the brief rules out.

## Trying a run without emailing anybody

```bash
npm run smoke:smtp                  # terminal 1 — a local server that accepts anything
npm run smoke:run "<pdf folder>"    # terminal 2 — drives a whole run through it
```

The local server accepts any sign-in, prints what it receives, and rejects one
address on purpose so the failure path is exercised too. Nothing leaves the
machine and no real mailbox is touched.

Both smoke scripts point Electron's `userData` at a temporary folder, so a test
run can never write its throwaway server or password into the real settings.

## Duplicate prevention

The record of who has already been sent lives in the **main process**, not in
the interface — the guard sits on the side that actually opens the connection,
so a mistake in a screen cannot cause somebody to be emailed twice. It lasts as
long as the application is open and is never written to disk, which is what §14
and §15 of the brief ask for together.

Starting a second run over the same people sends nothing: everybody already
sent is filtered out of the queue before the first connection is made. Sending
one failed employee by hand goes through the same check.

Because that record only lives in memory, closing the window loses it — so
closing is guarded while a run is in progress, and after one has finished until
a report has been saved. Both cases explain what would be lost rather than just
asking "are you sure".

## The installer

```bash
npm run package
```

Produces `release/Attendance Mail Sender Setup <version>.exe` — 88 MB, NSIS,
per-user (no administrator rights needed), with a desktop and Start Menu
shortcut. The signature templates ride along in `resources/templates`, so the
installed application finds them without the project folder.

The icon is generated by `scripts/` at build time into `build/icon.ico` — the
same gold envelope on navy as the sidebar mark, at seven sizes so Windows picks
a sharp one for the taskbar and the installer.

**It is not code-signed.** No certificate was available, so Windows SmartScreen
shows "Windows protected your PC" on first run and the operator has to choose
More info → Run anyway. This is documented in the Thai installation guide. If a
certificate is bought later, adding it to `electron-builder.yml` is the only
change needed.
