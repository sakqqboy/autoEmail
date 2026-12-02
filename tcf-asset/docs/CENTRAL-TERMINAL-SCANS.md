# Central raw Time Attendance

API migration 042 adds shared, append-only raw **TCF** terminal history in PostgreSQL. The API reads the configured TCF scanner through the office VPN, using the existing read-only SDK and its shared 60-second cache. It never disables the scanner, clears logs, or accepts a client IP address or communication key. Opening Time Attendance can request a central sync; manual requests within one minute share the saved result. This raw-history service has no independent automatic poller.

The existing `readTerminalScans` organization grant, HR fallback when no access profile exists, and `SYS_ADMIN` authorize every route. The shared `time-attendance` App control also applies. This access is separate from Network Monitor's stricter IT-only rule.

- `GET /scanner-attendance/settings`: configured terminal descriptors, without keys or public fallback addresses.
- `GET /scanner-attendance/terminals/tcf/state`: current import status and last successful timestamp.
- `POST /scanner-attendance/terminals/tcf/sync` with `{}`: read and persist raw records. Failures return an explicit `ERROR` state, preserve the previous successful timestamp and history, and hide raw SDK errors.
- `GET /scanner-attendance/terminals/tcf/scans`: `from`, `to` (inclusive Bangkok dates), `search`, `limit` (1–200), `offset`. Returns `records`, filtered `total`, and `summary` (`total`, `today`, `peopleToday`, 24 hourly counts).
- `GET /scanner-attendance/terminals/tcf/export`: same date/search filters; returns `{csv,records}`. CSV escapes spreadsheet formulas, includes a UTF-8 BOM, and is limited to 100,000 records / 8 MB.

Deduplication uses terminal ID, exact normalized device user ID, timestamp, verification and punch codes. Hardware UID is unavailable from this SDK and remains blank. Missing verification/punch codes remain `null`; they are not invented as zero. Names require an unambiguous exact scanner binding in the shared directory. Stored device IP/port identify the server-configured terminal, rather than claiming which private/public transport endpoint answered. Existing local SQLite history is not uploaded or merged automatically. Raw records have no automatic expiry; append-only grants/triggers prevent application updates and deletes.

`IAPF_FINGERPRINT_ENABLED=false` is the release default and Production setting. The owner explicitly paused IAPF scanner integration because those employees currently sign in through TCG Workspace. No IAPF native connection is attempted when disabled, and no processed TCG clock-in data is substituted for scanner records. IAPF descriptors/state explain that pause; raw sync/query/export reject IAPF. Workforce scanner results identify the disabled source and include `coverage` with included/excluded employee counts and excluded source IDs. The scanner denominator excludes employees assigned to a disabled office. Partial coverage stays explicit and does not prove absence.

Required runtime configuration remains `WORKFORCE_ENABLED=true`, the existing server-side `TCF_FINGERPRINT_*` values, and a working office VPN route to the TCF scanner. Communication keys stay on the server. No new package or client-side secret is required.

Validation: `central-terminal-scans-api.test.ts` runs against the real TEST PostgreSQL schema/routes with only the scanner read mocked. It covers central access/App control, configuration secrecy, arbitrary-target rejection, deduplication, cross-user history, Bangkok filtering, pagination, safe export, stale history after sanitized failure, and skipped IAPF coverage. Real Production native read verification is a separate operational check.
