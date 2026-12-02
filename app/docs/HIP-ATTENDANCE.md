# IAPF attendance — Local 0.6.49

The user confirmed IAPF Charter Building's HIP source as `192.168.10.10:5005`, machine number 1. The 2,088 stored attendance events ending on 16 October 2026 are expected historical data. A successful current read remains healthy even when the newest event is older than today. Public `83.118.61.200` is not an IAPF fallback.

TCF keeps its existing ZKTeco reader and `192.168.1.163:4370` configuration. The IAPF reader is separate; neither terminal's record IDs are matched to employees at the other office.

The API's `scanner-reader.ts` dispatches IAPF to the vendor FK623 Windows SDK in an isolated 32-bit PowerShell process. Credentials pass through stdin; the configured Local communication key is protected by Windows CurrentUser DPAPI in `api/.local/`. No password enters the renderer, command arguments, reports, or committed source. The SDK reads all attendance logs, disconnects in `finally`, and exposes no setting, clock, template, restart, or deletion operations.

HIP returns a padded enrolment-ID field. Decode the first field as the vendor application does, preserving letters and leading zeros. Retain events with a genuinely blank ID as blank/unassigned; do not invent a user ID, match them to a person, or discard the event. Verification/punch codes remain the original HIP codes rather than ZKTeco labels.

TCF and IAPF are fully separate sites and scanner populations. Employees use only their own company's scanner. Both feed one shared employee database after separate acquisition. TCF retains its verified office LAN/VPN route. IAPF resolves and binds its own Windows source route to the approved `192.168.10.10:5005` endpoint; it does not check TCF's NAS identity, VPN or connection readiness. A TCF outage does not prevent IAPF reads; an IAPF failure does not prevent TCF reads. Neither source falls back to the other scanner. Network Monitor connectivity does not imply attendance authentication; Time Attendance performs the actual native log read.

PostgreSQL migrations 43–44 add IAPF to the existing append-only raw ledger and permit blank enrolment IDs only for HIP. Per-terminal deduplication, HR/admin permissions, CSV escaping, and failed-read retention remain enforced. Time Attendance selects TCF/IAPF, displays the newest actual scan separately from successful synchronization, and keeps office filters isolated.

The SDK is Windows-only. Local Windows is verified; the Production Linux API remains 0.2.16/schema 42 and has not been deployed or enabled for HIP. A Windows collector or another verified Linux-compatible transport is still needed before enabling this on that host. Do not treat the Local native DLLs as Linux-compatible.

Evidence and test results: `../../output/iapf-integration-0.6.48/`. The first Local import was rolled back by exact task-owned row IDs and timestamp to correct padded IDs; its backup is in `api/.local/`. TCF's 41,031 existing rows remained unchanged and append-only protections were restored in the same repair transaction.
