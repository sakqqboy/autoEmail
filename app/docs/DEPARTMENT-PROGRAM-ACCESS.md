# Department program access — Local 0.6.56

API 0.2.24 / PostgreSQL migration 047 / SQLite unchanged at 9.

App control now has two pages:

1. **Program groups** lists the complete 23-program catalogue, including disabled programs and Email for New Employee. Search by name, filter classification/owner, then Edit group to select Department only or Public. Department only selects one department and its View only, Full access or No access level. The global Enable/Disable control is separate.
2. **Assign public programs** selects a receiving department and shows every public program. Check a program to grant Full access; optionally change it to View only. Uncheck it to revoke access. Every assigned and enabled public program appears on the receiving department's page, even if the original static catalogue did not place it there.

The new `program_catalog` table stores scope, owner, revision and audit identity. Migration 047 classifies a program as public when an existing non-owner grant exists, preserving every old permission and revision. Public scope does not grant access to additional departments automatically. Converting back to Department only atomically assigns the selected owner level and clears all other department grants; publishing it again cannot revive old grants. Group changes and assignments lock the same catalogue row and reject stale revisions. App control is fixed to IT only.

The entrance icon is a matte royal-blue application window with white program tiles and a gold control slider, generated with the built-in imagegen tool. The saved asset is `src/renderer/src/assets/portal/program-app-control.png`; its exact prompt is `build/app-control-art-prompt.md`.

Audit is the sixth receiving department and has its own Announcement program. It maps to the existing AUDIT / Financial Audit database identity, including Audit, Audit Department and Financial Audit Department aliases. Existing members, roles and request-only stock classification are preserved; adding the portal department does not create a warehouse or grant the AUDITOR system role. Other programs start with No access for Audit, except the shared IT issue service. IT assigns additional grants as needed. The matrix now contains 132 configurable choices (6 departments × 22 programs), plus the fixed IT-only App control.

IT opens **IT → Program Permission → App control → Assign public programs**, chooses the receiving department, then assigns access:

- **No access**: no program entrance; program API requests are refused.
- **View only**: read the program; creation, editing, deletion, sending and operational commands are refused.
- **Full access · Create / Edit / Delete**: operate the existing program workflows.

No access is the absence of a grant. There are two granted access levels. App control itself is permanently reserved for IT. The previous global off switch remains effective for existing disabled programs; IT may enable those in App control. Initial department choices follow the former department placements and shared services. No employee-code or SYS_ADMIN bypass applies to the program policy.

Permissions are stored centrally in `department_program_access`, with a revision and an audit trigger. Concurrent stale edits return 409. API requests load current policy from PostgreSQL. The Windows main process fetches fresh policy before local privileged work; failed/missing policy is denied. Entrances refresh every 30 seconds and on visibility changes; open screens show a read-only banner or lose access. A change governs new requests; it does not roll back completed operations or cancel work already accepted by the server.

Record ownership, warehouse roles, approval separation, available stock, provider permissions and immutable history still govern the operations each program supports. Full access does not invent a delete operation for append-only records. Self-profile attendance, addressed announcement feeds, chat and the shared directory used by Home retain their existing data visibility rules. Only IT can change access identities and functional department mappings. Department membership comes from the authenticated API directory, never a browser-supplied department.

Endpoints:

- `GET /app-control`: global availability, effective `access`, authenticated `department`, complete `catalog`, `canManage`, and the full `matrix` for IT only.
- `PUT /app-control/catalog/{moduleId}`: `{ scope: 'department' | 'public', ownerDepartment, revision, ownerAccess?: 'none' | 'view' | 'manage' }`; IT-only. Owner access is applied for department-only scope; omission on a changed private group defaults to Full access.
- `PUT /app-control/departments/{department}/{moduleId}`: `{ level: 'none' | 'view' | 'manage', revision: number }`; returns the saved row.
- `PUT /app-control/{moduleId}`: existing global availability contract.

Local package: `app/release/TCF Connect Local/Install.bat /silent`.
Start live development from `app/Launch Local.cmd`.
Production remains 0.6.43 / API 0.2.16 / schema 42. No server upload or automatic-update package is part of this change.

Compatibility: API 0.2.24 enforces a minimum Windows client of 0.6.56 even when an older environment setting is present. Deploy the API migration and signed client update together when deployment is explicitly authorized.
