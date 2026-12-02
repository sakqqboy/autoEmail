# HIP FK623 reader

Vendor files were extracted from HIP's official Premium Time installer without executing the installer or patch:

- https://hipcare.net/download/program/setup-pm-series-8-v2.0.4-%2801092022%29.zip
- Archive SHA-256: `93737eb9ac6f96e657d79427fc8af650a0e41edd7da49e2eef6d6170773726e6`
- Extracted file hashes: `sdk-sha256.json`.
- API reference: https://nkinternet.com/wp-content/uploads/2024/06/fkattend_manual.pdf

P/Invoke declarations, the application license constant, TCP protocol flag, log API and ID-field decoding were checked against `HIP Premium Time.exe` (`FK623` / `FK623F63`) from that archive. Use the x86 host even when Node is x64. The original `GetLog` separates the enrolment ID from padding; our adapter retains it as a string instead of converting it to an integer.

Only connect, load all attendance, enumerate attendance and disconnect are imported. No fingerprint templates or device mutation functions are exposed. This directory belongs on the Windows API/collector host; it is not shipped to Electron renderers. Preserve vendor ownership and distribution terms.
