# Configuration Reminders

The IT department records configuration expiry work once and TCF Connect uses
the same server row in two places for every IT employee:

- **My Task calendar** — the work appears on `remindOn` as soon as it is saved.
- **Notification bell** — it lights when Bangkok's calendar date reaches
  `remindOn` and stays lit until the team marks the item updated.

There is no background scheduler and no copy per employee. `/for-me` calculates
whether an active row is due whenever a signed-in client polls it, so a laptop
that was closed on the reminder date still shows an overdue item when reopened.
Completing it is a shared team action: one IT employee marks it updated and it
leaves every IT calendar and notification list together.

## Access

The program is an internal IT module. The API returns an empty `/for-me` list
outside IT and refuses management calls outside IT; `SYS_ADMIN` remains a
break-glass management path. The server makes this decision from the caller's
directory department, never from a department sent by the client.

THAI DATA maintenance begins with one **Check / renew token** button. A current
saved token is tested first. If it is missing, expired or refused by the
provider, the central server uses the separately encrypted renewal account to
sign in, proves the new token can read service `1015571`, stores it encrypted,
and tests the connection in the same action. The renewal account is configured
once by IT and its password is never returned to a workstation. When THAI DATA
requires two-factor authentication, the screen accepts its official six-digit
email code and the central server encrypts the returned trusted-device token
for later one-click renewals. A provider login change stops safely; IT can then
open the exact mailbox-management page and use **Manual token**.

## Dates

Both dates are plain `YYYY-MM-DD` calendar days. The screen defaults
`remindOn` to one calendar day before `expiresOn`, while allowing IT to choose
an earlier day. The database refuses a reminder later than expiry. Due status
uses `Asia/Bangkok`, not the server process's local timezone.

For example, a configuration expiring on 5 October gets a default reminder on
4 October. An expiry should only be recorded when the underlying credential or
setting really expires; the current DirectAdmin `TCFConnectMail` Login Key was
created with Never Expires, so it should not receive a false dated reminder.

## Endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /configuration-reminders/for-me` | Active reminders for an IT employee; empty outside IT. |
| `GET /configuration-reminders` | IT management list, including completed history. |
| `POST /configuration-reminders` | Create `{ programName, configurationName, expiresOn, remindOn, details? }`. |
| `PATCH /configuration-reminders/{id}` | Complete a shared reminder with `{ status: "COMPLETED" }`. |
| `GET/PUT /configuration-reminders/thaidata-credential` | Read safe status or replace the encrypted expiring THAI DATA token. |
| `POST /configuration-reminders/thaidata-credential/test` | Test the saved token by reading the provider mailbox count. |
| `POST /configuration-reminders/thaidata-credential/renew` | IT-only one-click sign-in, validation, encrypted replacement and connection result. |
| `POST /configuration-reminders/thaidata-credential/renew/confirm` | Complete a short-lived IT-bound THAI DATA verification challenge, remember the device encrypted and finish renewal. |
| `GET/PUT /configuration-reminders/thaidata-renewal-account` | Read safe status or replace the separately encrypted renewal email/password. |
| `GET/PUT /configuration-reminders/directadmin-credential` | Read safe status or replace the encrypted permanent DirectAdmin credential. |
| `POST /configuration-reminders/directadmin-credential/test` | Test the saved DirectAdmin login and Login Key. |

Migrations `017_configuration_reminders.sql` and
`018_managed_configurations.sql` own the table and its date/status constraints.
Managed provider credentials are stored only as AES-256-GCM ciphertext in
`encrypted_payload`; the separate master key is not in PostgreSQL. List and
status endpoints never return either secret.
