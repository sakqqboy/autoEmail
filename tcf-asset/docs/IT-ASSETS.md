# IT Asset register (schema 29)

Local 0.6.69 / API 0.2.33 / schema 50 adds Hardware UUID and a **PC Setup history** tab to every computer. History preserves the operation type, selected reason, notes, Bangkok date, operator, before/after asset snapshots and the Windows operation outcome. Cleanup preparation is not reported as completed cleanup. Assignment and repair records created from PC Setup continue to appear in the original Ownership history and Repairs tabs.

PC Setup and IT Assets now share the complete asset form. The dedicated PC Setup API permits verified IT users with PC Setup access to read the required computer records, IT stores and active employees. Full access also permits registering/updating a computer, transferring custody and opening a repair through the existing atomic stock services; it does not confer general IT Assets administration. See `app/docs/PC-SETUP.md` for native inventory fields and identity matching.

New main-process-only routes: `POST /pc-setup/computer/inspect`, `POST /pc-setup/computer/save`, `POST /pc-setup/computer/records/:id/status`. The first is a read; the latter two require Full PC Setup access. The renderer never chooses which host to inspect. History rows cannot be deleted or edited apart from the allowed Prepared → Running → Succeeded/Failed outcome transitions. Older prepared work cannot start once the asset's rowVersion changes.

Local update (21 Oct 2026, development 0.6.22): the hero now follows the
larger editorial reference layout, with asset chips, a gold action and a
technical grid behind the existing hardware artwork. Metric cards use a
polished glass finish without upper-right line icons.

Local update (21 Oct 2026, development 0.6.21 / API 0.2.5): the main IT Asset
boxes now use the same 1px edge thickness as Home. A transparent illustration
of linked hardware replaces the old monitor and orbit artwork in the hero.
Production remains Windows 0.6.9.

Local update (21 Oct 2026, development 0.6.20 / API 0.2.5): the register uses
Home's navy glass with crisp green, blue, cyan and gold edges, stronger colour
inside the cards, and no outside glow or soft text effects. The HR computer
availability endpoint counts IT-owned assets in a COMPUTER category with
`IN_STOCK` status, then subtracts active computer request reservations. The
manual computer stock editor is removed from the IT request screen. The old
stock update endpoint now rejects writes. Production remains Windows 0.6.9.

IT ASSET opens on the asset register. Other departments retain their request
screens. IT staff manage records; auditors can read. The API enforces this
independently of the client and App control remains authoritative.

The initial categories are Computers and IT equipment. IT can create, rename,
reorder and remove empty categories, choosing a colour and whether computer
specifications apply. Removal deactivates a category. Categories containing
assets must be emptied first so records retain their classification.

Each physical piece has a permanent unique asset tag, optional serial number,
name, category, owning IT warehouse, physical location, condition, brand/model,
purchase date/cost in THB, supplier, invoice, warranty expiry and notes.
Computers additionally expose CPU, RAM, storage, OS, hostname, IP and MAC.
Duplicate serial numbers are refused case-insensitively. Each asset is one piece.

## Lifecycle and stock

- Register: creates an ASSET item and `asset_units` entry and posts one RECEIVE
  in the existing stock ledger, atomically, dated today in Bangkok.
- Assign: select an active directory employee and date. Posts ISSUE for one
  piece and snapshots employee name/code/department and start date.
- Receive back: closes that assignment with end date/note and posts RETURN
  against the original issue. Historical snapshots survive directory changes.
- Send for repair: requires an available device (receive it back first),
  problem, provider and date; optional ticket/reference. Posts ISSUE to IT,
  then marks the physical unit REPAIR. It is unavailable for assignment.
- Complete repair: outcome, date and cost (0 for warranty service) close the
  repair record and post RETURN against its original issue.

Stock changes use `postItAssetMovement` beside the existing ledger writer:
ledger, unit and history commit or roll back together. Existing period locks,
freeze counts and quantity guards still apply. The asset row is locked to
prevent concurrent assignment/double return. Edits use `rowVersion`.
Dates cannot be future-dated or precede the last recorded movement.
Open custody/repair records block movement through older stock routes until
closed in this screen. There are no history-delete endpoints; database triggers
refuse deletes and audit changes. Retirement/transfer retains existing approved
stock document workflows rather than adding an unapproved write-off shortcut.

Legacy tracked units owned by IT appear in All assets; Edit details can classify
them without receiving stock again. Earlier employee/repair history is not
invented. Legacy issues without an assignment record are returned using their
original stock document. The new-employee request capacity counter reads this
register. A request still does not identify a physical serial number
automatically. IT must record the assigned device in IT Asset during handover
so its physical status stays accurate. Active reservations are subtracted from
the number in stock; if historical reservations exceed the physical stock,
availability is shown as zero.

## API

All paths are authenticated under `/api/v1`, no-store, and in the desktop IPC
allowlist. Errors use the existing envelope.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/it-assets` | IT-owned physical units and current holder |
| GET | `/it-assets/options` | Categories, active employees, IT stores, canManage |
| GET | `/it-assets/:id` | Attributes and dated ownership/repair histories |
| POST | `/it-assets` | Register a physical asset and receive it |
| PUT | `/it-assets/:id` | Update attributes with rowVersion |
| POST | `/it-assets/categories` | Create category |
| PUT | `/it-assets/categories/:id` | Name, kind, colour, sortOrder |
| DELETE | `/it-assets/categories/:id` | Deactivate an empty category |
| POST | `/it-assets/:id/assign` | Employee, date, optional note |
| POST | `/it-assets/:id/return` | Date, optional return note |
| POST | `/it-assets/:id/repair` | Date, problem in note, vendor, reference |
| POST | `/it-assets/:id/finish-repair` | Date, outcome in note, cost |

Strict Zod bodies are defined in `it-assets.routes.ts`; desktop types live in
`shared/itAssets.ts`. Lists refresh every 10 seconds without overwriting open
editing forms. API integration tests use a separate test database. UI smoke
uses isolated mock records and never writes demo assets to the user's database.

## Local review data (19 Oct 2026)

The user's requested development fixture has ten Computers, `TEST-PC-001`
through `TEST-PC-010`. The first three are IN_STOCK at IT; the other seven
are ISSUED to clearly labelled fictional `[TEST]` employees. It includes one
closed loan and one completed repair so both history tabs can be reviewed.
The sample specifications, suppliers, prices and employee records are fictional.

`api/scripts/seed-local-it-computers.mjs` creates these through the asset services
and existing stock ledger in one transaction. It refuses any database except
127.0.0.1:5440/tcf_asset. A rerun verifies the fixture without resetting records
or creating duplicates; it stops if later user changes no longer match the fixture.
From `api`, run `node --env-file-if-exists=.env.local scripts/seed-local-it-computers.mjs`.

The older manual counter was 13 on hand minus 10 demo reservations. The new
counter reads the three `IN_STOCK` demo computers directly; those ten existing
active demo reservations mean zero more computers can be requested until they
are resolved or additional machines are registered.
