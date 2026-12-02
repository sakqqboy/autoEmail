# Windows updates — 0.6.42

Production 3 November 2026: Windows 0.6.42, API 0.2.15, schema 38. The installed
0.6.30 client on the release workstation completed a real signed automatic
upgrade to 0.6.42. Public full-download/signature/hash, manual bootstrap hashes,
and installed Production startup/HTTPS passed. This proves the release path on
this workstation; it does not establish completion on other employees' PCs.
Evidence: `output/production-0.6.42/`.

Version 0.6.7 added a mandatory check before session restore, database startup or
tool IPC registration. Existing open windows are focused by a second launch;
updates never interrupt an active work session. Development launches bypass the
gate. Installed builds check the fixed production HTTPS endpoint.

## Bootstrap for existing users

For workstations without the automatic updater, distribute `TCF-Connect-0.6.42-Update.zip`. Users extract the whole ZIP, save their
work, close TCF Connect and run `Update.bat` once. The script verifies the payload
hashes, rejects a different Electron runtime and prepares a sibling installation
before switching directories. It keeps the previous copy and opens the new app.
If a runtime is incompatible or missing, use the full Windows installer instead.
No administrator rights are required for the per-user installation.

Do not distribute the bootstrap before the production update endpoint is live:
0.6.7 deliberately blocks sign-in if it cannot authenticate a release manifest.

## Release hosting and authentication

- Public endpoint: `GET /api/v1/client-updates/latest.json` (no-store).
- Archive: `GET /api/v1/client-updates/tcf-connect-<version>-windows.zip`.
- `CLIENT_RELEASE_DIR` points to a dedicated directory on the API host. Only
  these two filename patterns can be served. Other files are inaccessible.
- Manifest format is `{payload, signature}`: base64 UTF-8 JSON signed using
  Ed25519. The public key is pinned in `app/src/main/updater/public-key.ts`.
- Payload includes format, version, runtime, archive name, byte length and
  SHA-256. Download is same-host HTTPS without redirects. Both byte length and
  hash must match before extraction; paths and required files are checked.
- `app/scripts/make-update.cjs` produces the manual ZIP and signed full-runtime
  automatic ZIP. The key is read from `TCF_UPDATE_SIGNING_KEY`, or from
  `%LOCALAPPDATA%/TCF Connect Deployment/update-signing-private.pem` on the
  release workstation. The private key is never uploaded or bundled. Preserve
  it securely; changing the pinned key requires a transition release.

## Installation and recovery

The current installation remains untouched during download and staging. A
PowerShell helper waits for the old process to exit, refuses other active
instances at the same executable path, renames the old folder to a unique
`TCF Connect.backup-<id>`, then moves the verified stage into place. It restores
the previous folder if replacement or immediate relaunch fails. The full
runtime is included so later Electron changes do not need another bootstrap.

The helper is launched using PowerShell `Start-Process -WindowStyle Hidden`:
direct Node `detached` launching was tested and PowerShell exited without
executing; an ordinary child helper was terminated with the parent job.
`original-fs` is required to read/write app.asar as raw bytes inside Electron.
These are tested against a real isolated Windows installation, not inferred.

Logs and plans are in the user's `updates` directory. Backups are deliberately
retained beside the installed program. If power is lost between directory
renames, IT can restore that backup after verifying the application is closed,
or rerun the full installer. Do not delete userData, Local State or settings.

Release order: back up production data/config/key; install API and additive
migrations; upload the versioned ZIP and verify its checksum; publish latest.json
last; verify public download/signature and the installed client; then distribute
the bootstrap. Keep the API's existing minimum client version during the initial
bootstrap rollout so people already working in an older build are not cut off.

Rolling back the API does not require dropping the added schema 31–38 tables/columns. Avoid a
database restore after new user writes unless a data recovery plan accounts for
them. For client rollback, ship a corrected build with a higher version: clients
will never install an older signed manifest over a newer installed version.
