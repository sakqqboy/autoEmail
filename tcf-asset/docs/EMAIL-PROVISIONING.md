# Email for New Employee

Development 0.6.22 / API 0.2.6 adds `GET /email-provisioning/new-starters/today`
for signed-in Home users. It returns only names, roles, departments and optional
directory chat/photo IDs for successfully created mailbox items whose recorded
start date matches the current Bangkok day. Drafts, unsuccessful creations and
other start dates do not enter the welcome ticker or daily welcome dialog.

HR creates a mailbox for somebody who has just joined. HR chooses the company
domain, checks the address and opens the mailboxes one person at a time.

Before creation, HR chooses for every new employee whether they already have a
computer or need one from IT. The screen counts IT Asset's IT-owned COMPUTER
units in `IN_STOCK` and subtracts active request reservations. If no computers
are available, HR cannot select **Request a computer from IT**. HR
may select only some employees when availability is below the batch size.

For each selected employee HR supplies a phone number, department and date of
birth. The submitted mailbox batch reserves one computer per selected person
and creates an IT request containing the requested email address, name, phone,
department and date of birth. Submission checks the live count under a database
lock, so two HR operators cannot reserve the same remaining computer. IT sees
all requests in submission order. Every IT employee can view the list, and the
first to press **Pick** owns that request. After a request is picked, only its
picker or an IT employee with Senior rank or higher can mark it **Done** or
**Unable to complete**. The latter requires a reason. IT records the physical
asset assignment in IT Asset at handover; completing the request releases its
reservation. Unable to complete also releases the reservation. Withdrawing an
unrun mailbox batch cancels its computer requests.

| Domain | Provider |
| --- | --- |
| `@tokyoconsultingfirmthailand.com` | THAI DATA shared-email API |
| `@iapf-auditfirm.com` | DirectAdmin `CMD_API_POP` at `sv-mail4.hostsevenplus.com:2222` |

It replaces clicking through the provider's portal once per person and the
spreadsheet that was how anybody knew what had been created.

It lives on this server, like announcements and chat, because HR colleagues on
two machines can work from the same truthful record. TCF Connect's screen is
`app/src/renderer/src/screens/NewEmployeeEmailScreen.tsx` and its copy of the
contract is `app/src/shared/provisioning.ts`.

## The rule everything else is arranged around

**HR owns the workflow from start to finish.** `requireProvisioner` and
`requireRequester` in `src/auth/guard.ts` both require
`departments.portal_department = 'hr'`. SYS_ADMIN remains a break-glass path
when directory data is wrong. TCF Connect lists the program only inside HR and
hides the form and Create controls from everybody else; the server checks again
on every call.

IT manages both provider credentials in Configuration Reminders. The expiring
THAI DATA token and the reusable restricted DirectAdmin Login Key are encrypted
in PostgreSQL and resolved only on the API server. HR never receives or enters
either credential.

## Where the token comes from

`src/modules/provisioning/token.ts`, and it is the one decision that changes how
the module behaves rather than where it points.

| | |
| --- | --- |
| **`STORED_CONFIGURATION`** — current production model | IT sets the THAI DATA token or DirectAdmin login and restricted Login Key in Configuration Reminders. PostgreSQL stores AES-256-GCM ciphertext; the API host owns the separate master-key file. HR sees only whether configuration is ready. |
| **`OPERATOR_TOKEN`** — compatibility only | Kept for older server tests and callers; the installed HR screen does not accept or submit a provider token. |
| **`OFFICIAL_KEY`** — compatibility only | A server environment credential remains supported by the low-level token source, but the installed application uses Configuration Reminders as its authoritative store. |

The separately encrypted THAI DATA renewal account also supports automatic
renewal. On opening Email for New Employee, the screen shows **Preparing Email
for New Employee…** and checks every configured domain before mounting the form
or request actions. The API checks the stored THAI DATA token's expiry;
if it has expired or is missing, the server signs in, proves the new token can
read the configured service, and saves it encrypted before answering the
connection check. DirectAdmin uses its permanent Login Key for a live connection
check. The workflow opens only after every domain is ready. A failed check keeps
it closed with a **Check again** button; leaving the page discards the pending UI
result. Opening it again performs fresh checks. Connection checks have a
120-second desktop timeout to allow renewal and validation to finish. If a token is rejected during a mailbox batch, the server
renews it and retries that mailbox once. IT can still use **Check / renew token**
explicitly. The API returns no provider secret to HR or the desktop. If the
provider requests 2FA, automatic renewal stops safely and IT must complete the
official six-digit challenge in Configuration Reminders. The trusted-device
token is encrypted with the renewal account for later renewals. A provider
login-contract change remains a safe stop with the manual portal/token fallback.

DirectAdmin never borrows the browser's session cookie. The Login Key must be
restricted to `CMD_API_POP`; it is not the DirectAdmin account password. IT
sets or replaces it at **Configuration Reminders → DirectAdmin and Login Key**.
The service decrypts it only when checking or creating an IAPF mailbox and
sends `username:login-key` directly to DirectAdmin.

A DirectAdmin Login Key is reusable, not a one-call credential. Its lifetime is
whatever was chosen when the key was created: a dated key stops then; **Never
Expires** remains valid until an administrator disables or deletes it. The
`TCFConnectMail` key created for this installation was set to Never Expires.
It is therefore permanent configuration: IT can view its masked status or
replace it, and it does not generate a calendar task or notification.

Both provider values are encrypted in
`configuration_reminders.encrypted_payload`; list endpoints expose only whether
they are configured. Dedicated IT endpoints return safe status and masked hints,
never either secret. The THAI DATA token's JWT expiry is stored as a calendar
date so all IT staff receive the normal reminder one day before it expires.

## The password

Updated 19 October 2026: when HR requests a computer from IT, successful
mailbox creation also saves the initial password as AES-256-GCM ciphertext in
`it_computer_requests.encrypted_email_password` (migration 027). Only the
IT/SYS_ADMIN computer-request endpoints decrypt it, with `Cache-Control:
no-store`. New Employee Computers displays **Initial email password** beside
the email with Show/Copy controls. This is the original password, not a live
password after the employee changes it. Historical passwords cannot be
recovered. For a request added after mailbox creation or an older request
without a saved password, IT can verify the mailbox and deliberately reset its
password from the request card. The replacement is shown only until leaving
that screen. General HR reads,
notification rereads, audit and logs still exclude passwords. Mailboxes without
a computer request retain the original one-time handover behavior. This scoped
exception supersedes the no-storage statements below.

Sixteen characters from `crypto.randomInt`, one of each group the vendor
requires, with `0/O` and `1/l/I` left out because the password is read off a
screen and typed by somebody who has never seen it before.
THAI DATA receives `mustChangePassword: true`, so its generated password is a
one-time handover. DirectAdmin's POP API has no equivalent flag: its generated
password is an initial password, and the note tells the employee to change it
immediately after first sign-in. In both cases it is shown once by TCF Connect
and never stored.

**It is handed over exactly once.** It is generated, sent to the vendor, put in
the note the answer carries, and dropped. There is no password column in
migration 014 and there never may be one; the audit detail holds the address and
the outcome and nothing else. A request read back later gets the same note with
a sentence where the passwords were, saying they are not kept anywhere. Somebody
who lost the first copy resets the mailbox from the mail portal.

`app/tests/provisioning.test.ts` fails if any shape in the app's contract grows
a `password` field, and `test/integration/provisioning-api.test.ts` greps the
tables and the audit log for a password that was actually generated.

## How a request moves

```
DRAFT ──continue──► SUBMITTED ──HR creates──► PROCESSING ──► COMPLETED
  │                   │                            │              PARTIAL
  └──cancel──┐        ├──reject──► REJECTED        └──► FAILED
             ▼        │
         CANCELLED ◄──┘
```

- **COMPLETED** — nothing outstanding. Everything was created, or already existed.
- **PARTIAL** — some created, some still to do. Running it again picks up where
  it stopped.
- **FAILED** — nothing was created and something is still to do.

`PROCESSING` means somebody is running it right now, and a second operator is
told so rather than sending the same people to the vendor twice. A `PROCESSING`
request that has not moved for fifteen minutes is treated as abandoned — a
server that died mid-run must not leave a request nobody can touch.

## Running a batch

One person per call to the vendor, and each outcome written before the next
person is attempted. It is the same shape as the send loop in TCF Connect's HR
tools and for the same reason: a batch that fans out is a batch where nobody can
say what happened to whom, and a server that dies halfway leaves a truthful
record either way.

| What the vendor says | What happens to the line | What happens to the run |
| --- | --- | --- |
| accepted | `CREATED`, with the time | carries on |
| already exists (409) | `SKIPPED`, with a safe summary | carries on |
| refused (4xx) | `FAILED`, with a safe HTTP-status summary | carries on |
| 5xx, 429 or a timeout | unchanged after three attempts | stops; HR checks the provider before resuming |
| **401 or 403** | renews and retries once when configured; otherwise left `PENDING` | stops if the retry fails |

Their token lasts about five hours and a batch can outlive one. The server
retries the same mailbox once after automatic renewal. If renewal needs IT or
the retry is refused, the rest stay `PENDING` and the request is `PARTIAL`.
Where *nothing* had been created yet the call answers `401`; otherwise the
result still carries the one-time passwords for mailboxes already created.

**Running it again never creates a mailbox twice.** Only `PENDING` and `FAILED`
lines are attempted; `CREATED` and `SKIPPED` are left alone. Migration 030
keeps the created mailbox's identity and outcome immutable while allowing HR
to complete its general details afterward. The account is on somebody else's
server, so the saved outcome must continue to reflect what happened there.

## General details after mailbox creation

A newly created mailbox may have no Employee Directory record. HR opens
**Edit detail** from the creation result or **Detail** from the list of mailboxes created
this month and edits the provisioning item itself. Position, department, start
date, birth date, phone and the computer choice are saved without creating or
requiring an employee record. The address, display name and creation outcome
cannot be changed on this page.

Choosing **Request a computer from IT** after creation requires department,
birth date and phone. The server checks available stock and creates an IT
request and reservation in the same transaction. HR can update those details
while the IT request is open. Switching back to **Already has a computer**
cancels an unpicked request and releases its reservation; after IT picks it,
HR must coordinate the change with IT. A computer request added after mailbox
creation has no stored initial email password, because the one-time creation
password is no longer available. IT can reset it through the mail provider if
needed.

## The address

`src/modules/provisioning/email.ts`. Letters, digits, dot, hyphen and underscore
before the `@`, no leading, trailing or doubled dot, and the domain must match
the service selected for the request: `@tokyoconsultingfirmthailand.com` or
`@iapf-auditfirm.com`. Narrower than RFC 5322 deliberately: the RFC
permits `"a b"@example.com`, no mail client in this office will handle it, and
HR is naming a person rather than exercising a grammar.

The case before the `@` is kept exactly as it was typed — `S.Marisa` is what
goes on the business card. The domain is lower-cased, because a domain is
defined to be case-insensitive. Two addresses that differ only in case are one
mailbox, and `sameAddress` is the only thing allowed to decide that.

The form **suggests** the company's convention — the surname's initial, a dot,
the given name, so `Marisa Samakkasettakorn` becomes `S.Marisa@…` — into an
empty field, once, and never overwrites a choice. The convention belongs to HR,
including its exceptions, and a program that renamed somebody's mailbox on their
behalf would be wrong in a way nobody notices until the mail bounces.

The screen makes the provider choice first with two visible domain cards (not a
drop-down), then shows its form. THAI DATA takes the mailbox display name and
full address and keeps the start/department/position metadata available for the
HR record. DirectAdmin shows only the employee name used in the handover record
and the mailbox username; the domain suffix is fixed on screen because
`CMD_API_POP` receives the local username separately from the configured
domain.

The request-level **Note (optional)** control was removed from TCF Connect. It
was only an internal label stored beside the batch; neither provider received
it and it never affected the address, generated password, quota, send limit or
mailbox creation. The API and database still accept historical notes so older
records remain readable, but the current screen sends none.

The rules are written down twice, here and in `app/src/shared/provisioning.ts`,
so the form can mark a bad address as it is typed rather than after a round
trip. `app/tests/provisioning.test.ts` reads both files and fails if they drift
— the same arrangement as the rank ladder in `auth/rank.ts`.

## The endpoints

Not in `openapi.yaml`, which is the stores contract; like `/chat` and
`/announcements`, this is a TCF Connect feature hosted here. The paths are on
the main process's allowlist in `app/src/main/api/tcf-asset.ts`.

| | |
| --- | --- |
| `GET /email-provisioning/settings` | The two domains/services, their credential wording, and what this person may be offered — `mayRequest`, `mayProvision`. |
| `GET /email-provisioning/employees/search?q=` | The employee picker, over this server's copy of the TCG directory. Somebody not in it yet simply does not appear; the name is typed instead. |
| `GET /email-provisioning/requests` | `status`, `outstanding`, `mine`, `q`, paged. HR, administrators and auditors may read it; other departments receive `403`. |
| `GET /email-provisioning/requests/{id}` | One request with every line and its outcome. `404`, not `403`, for somebody who may not read it — they should not learn it exists. |
| `POST /email-provisioning/requests` | `{ serviceId, items[] }`. Creates a `DRAFT`; `note` remains accepted only for older clients, and older clients that omit `serviceId` use the THAI DATA service. |
| `PATCH /email-provisioning/requests/{id}` | Replaces the lines. `409` once it has been submitted. |
| `PATCH /email-provisioning/requests/{id}/items/{itemId}/details` | HR owner updates the general details of a `CREATED` mailbox, including its computer choice. No Employee Directory record is required. |
| `POST /email-provisioning/requests/{id}/preview` | The dry run: format, selected domain, the same address twice, and addresses this server has already opened. Both providers use IT's server configuration. The response says whether the provider was consulted. **Creates nothing.** |
| `POST /email-provisioning/requests/{id}/submit` | `DRAFT` → `SUBMITTED`, shown as **Ready to create**. |
| `POST /email-provisioning/requests/{id}/cancel` | HR withdrawing a batch before it has run. |
| `POST /email-provisioning/requests/{id}/reject` | Compatibility endpoint for closing a submitted batch with a recorded reason; the current HR screen uses Withdraw before creation instead. |
| `POST /email-provisioning/requests/{id}/provision` | **HR only** (plus SYS_ADMIN break-glass). Confirms and creates in one call. The answer carries the request, every line's outcome, why the run stopped if it did, and the note with the one-time passwords in it. |
| `GET /email-provisioning/requests/{id}/notification` | The same note later, without the passwords. |

Audit actions: `request.submit`, `request.provision`, `request.reject`,
`request.cancel`, `mailbox.create`, `mailbox.refused`, `details.update`,
`computer.request.create`, `computer.request.cancel` — through `record_audit`,
in the same transaction as the change.

## The note that goes back

Plain text the operator reads, checks, and sends from their own mail client.
This server has no mail transport and is not getting one: TCF Connect already
owns sending, its mail password is typed into the app's own Settings screen and
encrypted there, and a second copy of that arrangement on a server that runs
unattended is a worse place to keep it.

It is in English, because every word in TCF Connect's interface is English and
the note is read on that screen before it is sent. A Thai version is a second
template chosen on the screen — an email a tool sends is one of the four places
Thai belongs — not this one quietly translated.

## Settings

| | |
| --- | --- |
| `THAIDATA_API_URL` | `https://api-sharemail.thaidata.cloud/api/v1` |
| `THAIDATA_SERVICE_ID` | `1015571` |
| `THAIDATA_EMAIL_DOMAIN` | `tokyoconsultingfirmthailand.com` |
| `THAIDATA_WEBMAIL_URL` | `https://mail-359.thaidata.cloud/` — printed in the note |
| THAI DATA provider token | Managed by IT in Configuration Reminders; not read from the HR form |
| `THAIDATA_QUOTA_BYTES` | `0`, the mail server's own default |
| `THAIDATA_PAUSE_MS` | `400` between one mailbox and the next |
| `PROVISIONING_SIMULATE` | `false`. `true` walks the whole flow and opens nothing — the screen says so in as many words |

DirectAdmin settings:

| | |
| --- | --- |
| `DIRECTADMIN_API_URL` | `https://sv-mail4.hostsevenplus.com:2222` |
| `DIRECTADMIN_SERVICE_ID` | `directadmin:iapf-auditfirm.com` |
| `DIRECTADMIN_EMAIL_DOMAIN` | `iapf-auditfirm.com` |
| `DIRECTADMIN_WEBMAIL_URL` | `https://sv-mail4.hostsevenplus.com/roundcube/` |
| `DIRECTADMIN_QUOTA_MIB` | `0` — unlimited, so a new empty mailbox appears as `0.000 / Unlimited` in DirectAdmin |
| `DIRECTADMIN_SEND_LIMIT` | `2000`, matching the supplied Create Mail Account page |
| `DIRECTADMIN_PAUSE_MS` | `400` between one mailbox and the next |
| `CONFIG_SECRET_KEY_FILE` | `.local/config-secrets.key`; generated once with 256 random bits and kept outside the database/source tree |

## Configuration Reminders

IT configuration has two explicit types:

- **No expiry (`PERMANENT`)** — visible and editable by IT, but never added to
  notifications or the shared calendar. DirectAdmin and Login Key is this type.
- **Has expiry date (`EXPIRING`)** — the server derives `remind_on` as exactly
  one calendar day before `expires_on`. Every IT employee receives the same
  notification and shared calendar task on that day.

Only IT and SYS_ADMIN can list or edit configuration. The DirectAdmin secret
endpoints use `Cache-Control: no-store`, never return the stored Login Key, and
never include it in audit or error detail.

The THAI DATA token is **Has expiry date (`EXPIRING`)**. Its expiry is read from
the JWT `exp` claim when IT saves it, and the server derives the reminder date.
The Configuration Reminders screen retains **Check / renew token** for IT.
The HR domain check automatically renews a missing or expired token through
the encrypted renewal account, validates it against service `1015571`, and
reports the connection in one action. When required, IT completes THAI DATA's
official six-digit verification on the Configuration Reminders screen and the
trusted-device token is stored encrypted. **Manual token** remains the fallback
for provider changes. If renewal cannot complete, HR sees
**FAIL! CONTACT IT DEPARTMENT** without receiving a secret.

`POST /configuration-reminders/directadmin-credential/test` performs a
read-only `CMD_API_POP?action=list` request with the stored login and Login Key.
It returns only connection status, the visible mailbox count and a safe message;
it never returns the credential or mailbox addresses. The Configuration
Reminders screen exposes this check as **Test connection**, and automatically
runs it after IT saves a replacement credential.

## Testing

Completion checks added on 2026-09-23:

- Migration 015 permits replacing draft lines under the application database
  role, while a trigger prevents deleting submitted or created lines.
- Every state change rechecks the request under a row lock. Concurrent Create
  calls cannot both claim the same batch; completed items refresh its heartbeat.
- Vendor error bodies are discarded because they can echo credentials. Responses
  use `Cache-Control: no-store`; credentials are never included in stored errors.
- The desktop allows a long-running batch to finish rather than aborting its
  one-time password response at the ordinary 20-second API timeout.
- The handover panel lives outside the status lists, so moving a completed card
  to Finished does not discard the only copy of its passwords. It clears when
  dismissed or when the operator leaves the screen.
- `electron scripts/smoke-provisioning.cjs` tests the HR workflow and handover;
  `PROVISIONING_QA_IT=true` confirms the internal program is hidden from IT.
  Both use fixture data and never contact THAI DATA.
  Set `PROVISIONING_QA_PREPARATION=success` or `failure` to verify the entry
  gate with controlled provider replies, including the case where only one
  domain is ready and an explicit retry after failure.

Neither provider integration is exercised against real mailboxes by automated
tests. HR must perform the first authorized live DirectAdmin run with a
restricted Login Key. A lost response requires a provider-side password reset;
the application cannot recover a password it intentionally did not store.

`test/unit/provisioning.test.ts` covers the password, the address rules, the
vendor's answers and the note, and needs no database.
`test/integration/provisioning-api.test.ts` covers the whole exchange against
real PostgreSQL with a stubbed provider — `npm run db:start`, `npm run
db:migrate`, then `npm test`.

The screen is checked in the running application, not only in unit tests:
`electron scripts/smoke-ui.cjs new-employee-email` in `app/` renders it against
a stand-in bridge and writes `app/out/screen-new-employee-email.png`, with the
complete HR workflow showing. That is how the "shown once" panel and the token
box were checked — both are things no unit test can look at.

**No test may reach the vendor.** `startServer` takes the provider as a
parameter and the test configuration sets `PROVISIONING_SIMULATE=true`, so a
test that forgets to pass one gets the simulator. A test that opened a real
mailbox would be a test that cannot be run twice, and the address it created
would belong to somebody eventually.

## What is not built

- **Deleting, suspending or renaming a mailbox.** Opening one is the whole
  scope. The others are a different conversation with different consequences.
- **Aliases, forwarding and per-person quotas.** Every mailbox gets the mail
  server's own default.
- **Anything about the account in TCG Workspace.** That is somebody else's
  system; this opens a mailbox and says so.
