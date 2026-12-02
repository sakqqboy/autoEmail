# Local Home attendance source

Updated 17 November 2026. API 0.2.38; installed desktop 0.6.74.

The live office collector now uploads to the shared Local API at
`http://127.0.0.1:9060/api/v1`, whose database is `tcf_asset` on
`127.0.0.1:5440`. Configure `LOCAL_ATTENDANCE_DATABASE=shared` in the API's
`.env.local` so Home, department member status and Attendance Record read
that same ledger. The previous `tcf_attendance_local` option is retained
only for explicitly selected isolated development work; it has no current
scans from the live collector.

Both options enforce a read-only ledger connection. Shared mode accepts
only Development, the loopback API and the `tcf_asset` database at the
fixed Local PostgreSQL address. Authorization and audited attendance
interpretation choices continue to use the main API database. Neither
normal nor forced Home refresh opens a scanner, VPN, SSH or TCG connection.

For a newly created shared development database, install the persistent
Local notification triggers by calling
`installLocalAttendanceNotifications(config.migrateUrl, true)` from
`api/scripts/local-attendance-notifications.ts` after migrations. The explicit
second argument allows only `127.0.0.1:5440/tcf_asset`. The default remains
restricted to the isolated attendance databases. This was applied to the
existing shared Local database on 17 November. No raw scans are rewritten.

Home listens to the shared database once for committed scans, employee
metadata and attendance choices. The minute refresh remains a fallback.
Scanner freshness, unmatched employee IDs and paused IAPF coverage are
reported independently of the displayed stored attendance count.

An automatic directory refresh during token verification can encounter a
roster employee code already owned by another identity. Only this optional
refresh is rolled back to a savepoint for that specific unique constraint.
The authenticated caller's own identity update, active status, roles and
program permissions must still succeed. Explicit directory refreshes and
conflicting caller identities continue to return an error; identities are
never merged or reassigned by this recovery.

These are Local API changes. No desktop rebuild or Production deployment
is required to use the corrected source with the existing Local client.
