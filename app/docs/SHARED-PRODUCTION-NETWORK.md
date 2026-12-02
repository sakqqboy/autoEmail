# Shared Production Network Monitor

19 November 2026. Production API 0.2.43/schema 59 and signed Desktop 0.6.81
are published. [Data Service Console 1.7.1](DATA-SERVICE-CONSOLE.md) uses a
PowerShell text console and a separate restart password. Installation on office
PC 192.168.1.20 remains an operator step.

## Data flow

```text
Office computer 192.168.1.20 — TCF Connect Data Service
                    │ one destination, acknowledged durable uploads
                    ▼
          https://kpconnext.com/api/v1
                    │ saved readings and current Production permissions
              ┌─────┴─────┐
              ▼           ▼
    Production viewer   Dev viewer: Production · Read only
```

The viewer never connects directly to PostgreSQL or office equipment. A viewer
does not launch Data Service, require a local scanner, or wait for a VPN.
Data Service must run on the office computer to collect fresh readings.
When it is offline, the viewer reports old or missing observations honestly.

## Choosing the source

Open **Account menu → Network Monitor**. This entrance is available even when
the Development API cannot supply the ordinary department menu. It does not
grant access to data: the selected API checks the signed-in user's permission.

In a Dev/Local viewer, choose **Data source → Production · Read only** to read
the shared office inventory, Internet readings, HPE, printers, server telemetry,
and incidents. **Development API** retains the existing development workflow.
The preference is per signed-in user inside the existing isolated Windows
profile. No token or password is included in the preference file.

Ordinary Production viewers use Production automatically. Other programs,
attendance interpretation, business records and App control continue to use
their existing API; this selector does not switch the whole application.
There is no Dev ingestion prerequisite and no second collector destination.

The Production app exposes **Restart Data Service** after the control API confirms
IT Full Network Monitor permission. The Local app enables restart on the loopback
**Development API**. Local's **Production · Read only** uses stored viewer routes.

## Read-only enforcement

- The native transport permits only the inventory, live saved readings and
  incidents GET paths. It rejects all writes, scan requests, enrollment,
  hardware controls, proxy/device access and unknown query flags before sending.
- Those reads use `/network-monitor-viewer`, `/network-monitor-viewer/live`, and
  `/network-monitor-viewer/incidents` over the fixed trusted Production HTTPS
  origin. Redirects are rejected. A `stored-v1` response header is required.
  An older server produces an unavailable message; there is no fallback to its
  legacy GET handlers, Local ingestion, device transport or another server.
- The API boundary accepts GET only, parses an explicit set of query fields,
  checks the current Production program policy, and invokes saved-data readers.
  Its sign-in path verifies the existing TCG token and loads an already existing
  active matching Production identity. It never upserts users, bootstraps roles,
  updates last-login timestamps, synchronizes the directory or obtains device
  credentials. An unknown or mismatched identity is denied for IT review.
- The same TCG session token already held in the native process is used only
  with the trusted API. No Production session file or secrets are copied into
  Dev, and no credentials enter the renderer.
- Changing source clears the display and notification state. In-flight
  Production responses are discarded after a source or account change.
- Refresh and periodic polling reread stored data. They do not enqueue collection.
  Observation timestamps and stale/unavailable states remain visible.

## Data Service preparation

The Production console packaging command is:

```powershell
# Run from attendance-collector only after deployment/package authorization.
npm run package
```

This prepares the manual console installer ZIP for the fixed Production target.
A viewer's shared Local server.json cannot redirect the Production producer.

Production uses its existing `TCF Attendance Collector` Windows profile. DEV
queues remain in their original profiles. `bindQueue` rejects a destination
change. This work does not copy, delete, relabel or migrate pending/unacknowledged
records or encrypted accounts. Do not uninstall/erase the old DEV profile during
cutover. Review any pending data with its original destination before retiring
that producer. The office operator uses the intended Production account and
existing permission requirements; no stored secrets are transferred by this work.

Inbound server telemetry is accepted and displayed in Production as well as
Development. This only persists uploaded observations; it does not enable a
central SSH reader, VPN, route probe, startup job or provider login.

## Live release and office handoff

The signed Windows release 0.6.81 and manual Data Service Console 1.7.1 ZIP are
available through the Production HTTPS release endpoint. See the
[Production console installer](https://kpconnext.com/api/v1/client-updates/tcf-data-service-1.7.1-production-console.zip).

At office PC 192.168.1.20, quit the previous Data Service from its tray menu,
extract the complete ZIP and run **Install Console.cmd** with the same Windows
account. Use `login` and `remember-office` when setup is needed. Set the separate
password with `restart-password`, then use `start`. Configure HPE there if needed.
The collector uses the remembered physical office LAN.

Network Monitor and Attendance permissions are independent. The current
Production IT policy permits Network Monitor; Attendance remains paused and
its existing queue is preserved. No department permission was expanded.

At the release check there were zero Production control enrollments and zero
office Data Service batches. Measurements and the restart control depend on
installation and setup on .20. Release evidence is in
`output/production-0.6.81/DEPLOYMENT.md`.
