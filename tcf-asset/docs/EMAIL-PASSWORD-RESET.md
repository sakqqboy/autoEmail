# Reset email password

IT → **Reset email password** accepts a full company email address, detects its
provider from the server's configured domain and verifies the address against
that provider's live mailbox list. Unknown domains, aliases that are not real
mailboxes, missing credentials and failed mailbox checks stop before mutation.
The server enforces IT or SYS_ADMIN authorization on both endpoints.

For @tokyoconsultingfirmthailand.com (THAI DATA), both random and manual resets
explicitly clear the provider's change-password-at-next-sign-in flag. The
employee can keep using the replacement password without choosing another one.
If clearing the flag fails, the password handover remains available with a
warning that IT must check the mailbox policy; no reset is retried automatically.
This applies to password resets; new-mailbox provisioning keeps its existing policy.

- `POST /email-password-reset/check`: `{ address }`; returns the verified mailbox
  address, provider, domain and simulation status.
- `POST /email-password-reset/reset`: `{ address, operationId, mode, password? }`.
  `mode` is `random` or `manual`. The server rechecks the mailbox and authorization.
  Random uses the existing crypto generator (16 characters). Manual accepts
  12–128 printable ASCII characters without spaces, including upper/lowercase,
  a number and a symbol. The screen also requires a matching confirmation.

The provider credentials come from the existing encrypted Configuration
Reminders stores. No credential is entered or returned by this screen.
No password reset is retried automatically. A timeout or ambiguous answer is
reported as unknown, never as a successful reset. A successful password appears
only in that response, masked with explicit Show and Copy controls. It is not
stored in browser storage, PostgreSQL, audit detail or a later response.

Migration 026 stores only operation identity, actor, mailbox, provider, status
and timestamps. Durable operation IDs reject repeated submissions, and a unique
active mailbox claim prevents concurrent resets. Claims left by a process crash
become unknown after five minutes when another deliberate request is made.
Audit records capture start and outcome without either kind of credential.

## Provider contracts checked 9 October 2026

- [DirectAdmin legacy API](https://docs.directadmin.com/developer/api/legacy-api.html):
  GET `CMD_API_POP?type=quota&domain=…&user=…` reads the existing quota in bytes;
  POST `CMD_API_POP` with `action=modify`, `domain`, `user`, `passwd`, `passwd2`
  and the existing `quota` changes the password. The request omits `limit`
  and account renaming fields. Unreadable quota stops the mutation.
- [THAI DATA mailbox portal](https://enterprise.thaidata.cloud/shared-email-hosting/1015571?tab=mailboxes):
  the public frontend bundle `/_nuxt/Cs4w1ep0.js` defines POST
  `/api/v1/shared-email/service/{serviceId}/mailbox/{encodedAddress}/password`
  with `{ password }`, followed by `/must-change-password` with
  `{ mustChange: false }` for resets (updated 25 October 2026). A confirmed
  policy change returns `passwordChangeRequired: false`. If the second call
  fails, the response still reports the successful password change, conservatively
  sets `passwordChangeRequired: true`, and warns that a further change may still
  be required at sign-in.

Tests use mock provider transports and a development PostgreSQL database.
Do not reset an existing employee mailbox as an installation test. Production
rollout requires the user's explicit deploy instruction.

## Local verification — 25 October 2026

Windows 0.6.31 / API 0.2.9, schema 30: 595 desktop tests and 933 API tests
passed, including successful policy clearing and timeout/HTTP policy failures.
Random and manual UI smoke checks loaded the installed Local renderer with a
simulated bridge, verified the masked password and ready-to-use guidance, and
confirmed that repeat submissions remain disabled. All installed Local payload
files match the package. Local API health and schema checks passed against the
development database. No live employee mailbox reset was performed; provider
mutation tests used simulated transports. Production remains 0.6.30 / API 0.2.8.
