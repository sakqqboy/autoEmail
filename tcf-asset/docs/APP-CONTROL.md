# App control

IT opens **App control** from its department page to see all 19 catalogue programs,
grouped by their owning department, and turn them on or off for everyone. This
includes initially inactive programs such as ASSET, Document Mail Sender, and
IT Issue Case Report. The control itself is always on so IT can restore access.
An enabled program without an implemented screen opens its development notice.

The API stores each choice in `app_controls` (migration 025). An absent row means
the catalogue default (`ready` on, `planned` off). Explicit enabled and disabled
lists override that default at every entrance. Any authenticated user may read
these lists; only IT may
change it. The API validates program IDs and refuses to disable App control.

Each program has an Active or Inactive status. Its toggle displays **Active**
in subtle neon green or **Inactive** in subtle neon red. Both text and border
glow lightly.
App control stays active to preserve IT's management entrance. Read and save errors
use brief messages without endpoint details. Settings live on the API, including
the local development API described in [DEVELOPMENT-SERVER.md](DEVELOPMENT-SERVER.md).

TCF Connect refreshes the list when signed in, every 30 seconds, and whenever
the window becomes visible. Inactive programs are hidden from department pages,
the home screen, search, and program listings. They remain listed in App control.
The App control entrance and all setting changes are restricted to IT, including
when a non-IT user has temporary full program access or SYS_ADMIN. A program
already open can finish its current work; the switch blocks its next opening.
The control governs TCF Connect entrances. It does not terminate running jobs
or replace each program's own server authorization checks.

The App control icon is a blue program window with a gold power button,
matching the existing blue, white and gold program entrance artwork.
