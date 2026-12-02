# Data Service Console 1.7.1

19 November 2026. Data Service Console 1.7.1 works with TCF Connect 0.6.81 and
API 0.2.43 / schema 59. Restart uses the Data Service console's own password.
Production reads saved device data through the existing viewer endpoints and
sends authorized restart requests through the separate control endpoint.

## Runtime and installation

`attendance-collector/Start Data Service.ps1` supervises one portable Node worker.
The complete release excludes Electron, Chromium, renderer code and browser UI.
The text console supports status, login, HPE/MFA, remembering the physical office
LAN, start/stop, date, scanner key and local restart-password setup. Secrets are
entered at masked prompts and passed only through the child stdin pipe.

`Install Console.cmd` launches the text PowerShell installer. It verifies the
manifest, pinned Node 24.18.0 binary hash and valid OpenJS publisher, preserves
the profile, and retains the old console program in a timestamped backup. The
SHA256 manifest verifies the files in the manually installed console ZIP. Check
the ZIP against the release SHA-256 supplied by IT.

For first migration, manually choose **Quit data service** in the old tray menu.
The old graphical version has no graceful console-update receiver. Both the new
installer and supervisor refuse to proceed while that old process is running.
No process is force-killed. Later console updates use a local, per-user bounded
handoff: worker drains, writes acknowledgement, exits, then supervisor releases
its mutex. Only then does the installer replace program files.

Use the same Windows account for migration. Production retains
`%APPDATA%\TCF Attendance Collector` and its original SQLite queues and destination
binding. Legacy `secrets.bin` and `Local State` are preserved; the console decrypts
their supported v10 AES-GCM envelope through that account's DPAPI key and writes
a separate AES-256-GCM store whose random key is protected with CurrentUser DPAPI.
DEV and DEV gateway profiles/queues are never imported into Production. An old
GUI rollback sees its old credentials, not changes saved only by the console.

The worker lock prevents a second console writer to the same profile. Opening
the console again displays saved status. Existing matching sign-in startup is
changed to the hidden PowerShell supervisor; absent startup is not enabled. This
is a per-user background process, not a Windows service. It does not dial VPN,
use SSH, reboot Windows or issue hardware restart commands. Source development
launch uses the same text supervisor with the hash-pinned installed Node runtime.

## Prepared restart receiver contract

1. Operator enters `stop`, `restart-password`, then `start` locally. The separate
   password can have any nonempty length. Store versioned scrypt N=131072, r=8, p=1 with
   random 16-byte salt and 32-byte output; compare in constant time. No MD5 or
   plaintext password storage. These parameters follow the scrypt option in the
   [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
2. Local setup also creates an RSA-2048 encryption key pair. Its private key,
   verifier and random collector credential stay in the protected local store.
   Enrollment sends only the public encryption key; the API stores a SHA-256
   digest of the random collector credential, never the password verifier.
3. The Local sender obtains the collector public key in the desktop main process and encrypts a JSON payload
   containing collectorId, commandId, expiresAt and the entered password using
   AES-256-GCM with a fresh key/nonce; RSA-OAEP-SHA256 wraps that key. The password
   field clears immediately on submission. The API receives the sealed payload
   and redacts secret fields in logs. The renderer receives display and request metadata.
4. `POST /api/v1/network-monitor-control/restart` accepts collectorId, commandId,
   expectedGeneration, expiresAt and sealedPassword `{key,nonce,tag,data}`. API requires
   HTTPS in Production, current active IT identity and Full Network Monitor
   permission. It limits requests to five per actor per 15 minutes with a
   10-second cooldown and one active request per collector. TTL is at most 60s.
   Before queueing, the API checks that the selected generation is still online and ready.
5. Collector polls through outbound HTTPS every 10s with its existing authorized
   session plus `X-Collector-Control-Key`. It validates bound identity, current
   generation, command expiry, decrypted payload context and the local password.
   A persistent local limit also bounds password checks. Wrong passwords are
   rejected and audited without stopping collection. An older missing control
   endpoint backs off for five minutes; collection uses its existing API.
6. Before acceptance, PowerShell must confirm its restart handshake. The worker
   journals verification/acceptance in the existing network SQLite meta store,
   drains work before the deadline and exits 75. Only an armed supervisor treats
   75 as an authorized restart. Queues and unacknowledged batch IDs survive.
   Accepted state alone is not success: a different ready generation must report
   the completed command. Expired commands never execute; no late success is
   inferred. A timed-out drain keeps the old process and resumes only after the
   old stop has actually finished, so it cannot clobber the resumed runner.

API bearer identity plus role proves the authorized caller; it does not attest
to a particular TCF Connect executable. Existing viewer GET-only routes do not
gain command access. Restart success means the Data Service process is ready;
device availability and fresh upload acknowledgements remain separate status.
The API erases queued ciphertext on accept/reject/expiry. API logs redact control
credentials, sealed passwords, verifiers and private keys. No arbitrary command,
shell, PowerShell payload or Windows reboot is accepted by this contract.

In TCF Connect Production, open **Account menu → Network Monitor**. The card
appears when the Production API confirms IT Full access. In TCF Connect Local,
choose the loopback **Development API** to control an enrolled Local test worker.
The **Production · Read only** choice in the Local app uses the stored viewer
routes. Use **View restart status** while a command is pending. If the submission
response is lost, the app queries the original request ID until the result or
deadline is known.

## Actual collection cadence and proposed next step

The following is a **source audit**, not a live .20 benchmark. No device polling
interval or protocol was changed by this console release. Slow work and failure
backoff can extend the nominal intervals.

| Data | Current source behavior | Proposed near-realtime approach, not implemented |
| --- | --- | --- |
| Registered IP availability | `NetworkRunner.read()` schedules a fixed 60s cycle; per-device interval fields are not used by this worker. PING or TCP, 2s timeout, concurrency 4; SSH ports 22/2200 rejected. | 5–10s for approved registered IPs only, staggered, bounded concurrency and outage backoff. Do not repeat subnet discovery. |
| Printer status, toner and trays | Same 60s cycle after successful reachability. Four read-only vendor HTTP resources: model, supplies, paper trays, device status. | Status/fault 15–30s; supplies 1–5min. Prefer supported authenticated notification/event facilities plus reconciliation after support is verified. |
| HPE cloud | Same nominal 60s cycle; sites, per-site inventory and per-device detail. One site/three devices normally means five reads plus any authentication refresh. Returned timestamps are distinct from local polling time. | Keep 60s until provider quota and actual freshness are measured. Faster polling cannot make cloud telemetry newer. |
| Internet | 5s target; two small HTTPS checks, up to 1 MB speed sample every 60s. Both destination and office source are pinned and routes checked before/after. Python IP Helper is optional; PowerShell route fallback has a host cost. | Retain the current bounds; measure route helper overhead before optimizing. Do not reduce safety checks merely to make the graph smoother. |
| TCF attendance | Existing TCP4370 event listener, connection probe about 30s, full catch-up when missing/error or older than 10min. Upload wakes on a live scan; usual empty uploader tick 5s, heartbeat 30s. | Preserve event-driven scans and gap reconciliation. Attendance permission remains independent from Network Monitor. |
| Server CPU/RAM/disk | This headless collector has availability checks; it does not gain fresh server CPU/RAM/disk metrics through SSH. | A separately authorized local exporter: CPU/RAM/network 2–5s, disk 30–60s; upload bounded batches. No new exporter was deployed. |
| Upload and viewers | Network upload has a 30s retry target, but fresh reads/5s Internet samples wake it sooner; each upload also sends a heartbeat. Both viewers read the one central saved dataset. | Coalesce repeated values and heartbeats, commit once centrally, then fan out updates. Do not multiply device reads by viewer count. |

For viewer delivery, a central Server-Sent Events stream after committed ingestion
can reduce repeated full fetches and display latency without adding device reads.
SSE is a one-way server-to-client mechanism; auth, reconnect, retained event IDs,
stale states and bounded fan-out need implementation and validation.
[MDN SSE documentation](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events).
SNMP notification originators/receivers are a possible device event mechanism,
but support, security configuration and reliability must be checked per device;
this release adds no listener. [RFC 3413](https://www.rfc-editor.org/rfc/rfc3413.html).

These intervals are engineering recommendations, not a promise of zero impact.
Measure collector CPU/RAM, request counts, device response latency and upstream
freshness on an authorized office trial before adopting faster collection.
