# Announcements

Local 0.6.51 / API 0.2.22 replaces the historical rank and same-department posting gates below with IT's department program policy. View only permits reading announcements already visible to the caller; Full access permits composing from the selected program's source department. A cross-department `sourceDepartment` is accepted only after the server verifies Full access to that announcement program. Audience, scheduling and author visibility remain enforced. The Home audience feed is unchanged. See [department program access](../../app/docs/DEPARTMENT-PROGRAM-ACCESS.md). Production still uses its prior policy until deployment.

Every department in TCF Connect has an Announcement program. Somebody senior
enough posts from their own department and chooses which departments the
announcement is addressed to; everyone in one of those departments reads it on
their home screen.

It lives on this server rather than in the app because an announcement that
never leaves the machine that posted it is not an announcement. It is the
second TCF Connect feature here that is not about stock — `direct_messages` in
migration 011 was the first — and it uses the same sign-in the stores do, so
nobody has a second password.

## The three rules

**Only Assistant Senior and above may post.** This is a *rank* in the TCG
Workspace directory, not a role in this system. `users.tcg_role` carries it,
`src/auth/rank.ts` turns it into a number, and `requireAnnouncer` in
`src/auth/guard.ts` is what refuses. TCF Connect hides the compose box from
everybody else, and that is a courtesy — the server checks again on every post.

A rank the ladder does not recognise scores zero and is refused. `tcg_role` is
free text from somebody else's system, and a title nobody has agreed on must not
be waved through on the grounds that it sounds senior: a refusal is a sentence
the person can act on, a wrongly-allowed announcement has already gone out.

**An announcement is posted by a department, not by a person alone.** It goes
out from whichever department the directory places the author in, and the author
cannot choose a different one. "IT says" is a claim about IT, and the only person
who may make it is somebody IT contains.

**The author chooses who sees it, and the choice holds on the way out.** The
author chooses all departments or one or more named departments. The API reads
the caller's directory department, never a department supplied by the client.
An announcement is readable when:

- **You posted it.** The author can review even a future scheduled item.
- **It has started and your department is in its audience**, or it was sent to
  all departments. A colleague in the sending department does not get access
  unless that department was included.

Each item has a start and stop time. The duration must be positive and no more
than 48 hours. The home API returns active items in posting order; the
department archive retains ended items for their original audience. The client
refreshes the home queue while open.

TCF Connect lists each department's Announcement program to everyone, so an
addressed employee can open the sending department's page. The API filters its
contents, and only a senior employee of that department gets a compose box.

## The ladder

| Level | Rank | May announce |
| --- | --- | --- |
| Group Head | 100 | yes |
| Manager | 90 | yes |
| Assistant Manager | 80 | yes |
| Senior | 60 | yes |
| Assistant Senior | 50 | yes — the floor the customer set |
| Junior | 40 | no |
| Staff | 30 | no |

It is written down three times: here in `src/auth/rank.ts`, in the app in
`app/src/shared/announcements.ts`, and as the `rank_order` column of the
`positions` table seeded in `app/src/main/database/migrations.ts`. That is
deliberate — the app is packaged on its own and cannot import from this folder —
and `app/tests/announcements.test.ts` reads all three and fails if they drift.

## The endpoints

They are not in `openapi.yaml`, which is the stores contract; like `/chat`, this
is a TCF Connect feature that happens to be hosted here. The app's copy of the
shapes is `app/src/shared/announcements.ts`, and the paths are on the main
process's allowlist in `app/src/main/api/tcf-asset.ts`.

| | |
| --- | --- |
| `GET /announcements/posted-by/{department}` | What that department has announced, newest first, with `mayPost` and `yourLevel` for the screen. `{department}` is TCF Connect's own id — `hr`, `it`, `accounting` — never this server's codes; `departments.portal_department` is the column that translates. |
| `GET /announcements/for-me` | Active items addressed to the caller's department, oldest first, for the home screen. Somebody the directory has not placed in a department gets an empty list. |
| `POST /announcements` | `{ title, body, allDepartments, audience: [department ids], startsAt, endsAt }`. `allDepartments` defaults to false; when false, an audience is required. Both ISO timestamps are required together; omitted timestamps default to now through 48 hours for older clients. 403 below the rank, 400 for invalid input or a period over two days. |

## The tables

`announcements` and `announcement_audiences`, migrations 012 and 021. Append-only, with
the same `refuse_change` trigger `direct_messages` has and for the same reason:
an announcement people have already read must not quietly change or vanish
underneath them.

**Taking one down is not built.** When it is wanted it should be a `withdrawn_at`
column and a route that sets it, not an `UPDATE` from a console — the trigger is
there to make that the only way.

## Testing

`test/unit/foundation.test.ts` covers the ladder and needs no database.
`test/integration/announcement-api.test.ts` covers the three rules end to end and
needs Postgres — `npm run db:start` then `npm run db:migrate`, then `npm test`.
