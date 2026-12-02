import { useCallback, useEffect, useState } from 'react'
import { LoaderCircle, Megaphone, Send, Users } from 'lucide-react'
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  type Announcement,
  type AnnouncementBoard
} from '@shared/announcements'
import { DEPARTMENTS, findDepartment, type DepartmentId } from '@shared/departments'
import type { AppError } from '@shared/types'
import { Button } from '@renderer/components/Button'
import { ErrorBanner } from '@renderer/components/primitives'
import { PageFrame } from '@renderer/components/PageFrame'
import { useModuleBackLabel, useModuleDepartment, useNavigation } from '@renderer/state/navigation'
import * as api from '@renderer/state/assetApi'
import './AnnouncementScreen.css'
import { useCanOperate } from '@renderer/state/programAccess'

/**
 * &lt;Department&gt; Announcement — what this department has announced, and the
 * box for announcing something else.
 *
 * One screen serves all five. The department comes from the route, not from
 * the program id, which is the same rule the back button follows: see
 * `openedFromDepartment` in `shared/departments.ts`.
 *
 * ── Who may post, and who decides ─────────────────────────────────────────
 *
 * The customer's rule is Assistant Senior and above. This screen does not
 * enforce it and must not look as though it does: `mayPost` comes from the
 * server, which checks the rank again on the way in. What the screen does is
 * explain — a compose box offered to somebody who will be refused is worse
 * than no box, and a box withheld with no reason given is worse still.
 *
 * `yourLevel` is what makes the explanation honest. It is the level the
 * directory records, sent by the server; the sign-in's own `position` is a job
 * title and may read "Senior Accountant", which is not a rank at all.
 *
 * ── Who sees an announcement ──────────────────────────────────────────────
 *
 * The poster chooses. The audience is departments, not people, because that is
 * the only grouping both this application and the directory agree on. It is
 * seeded with this department already ticked and may be switched to all
 * departments. The author always sees their own post here; other employees
 * see it only if their department was selected.
 */
export function AnnouncementScreen(): React.JSX.Element {
  const closeModule = useNavigation((state) => state.closeModule)
  const department = useModuleDepartment()
  const backLabel = useModuleBackLabel()
  const id = department?.id ?? 'hr'
  const canOperate = useCanOperate(`announcement-${id}`)

  const [board, setBoard] = useState<AnnouncementBoard | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    const result = await api.announcementsPostedBy(id)
    if (result.ok) {
      setBoard(result.value)
      setError(null)
    } else {
      setError(result.error)
    }
    setLoading(false)
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <PageFrame
      back={{ label: backLabel, onClick: closeModule }}
      title={`${department?.name ?? ''} Announcement`.trim()}
      lede={`What ${department?.name ?? 'this department'} has announced, and who each announcement went to.`}
    >
      {error ? <ErrorBanner message={error.message} detail={error.detail} onDismiss={() => setError(null)} /> : null}

      {canOperate && board?.mayPost ? <Compose department={id} onPosted={load} onFailed={setError} /> : null}
      {board && !board.mayPost ? <p className="ann-empty">IT has assigned View only access to this program.</p> : null}

      <section className="ann-list" aria-label="Announcements">
        {loading ? (
          <p className="ann-empty">
            <LoaderCircle className="ann-spin" size={16} aria-hidden /> Loading announcements…
          </p>
        ) : null}
        {!loading && board?.announcements.length === 0 ? (
          <p className="ann-empty">Nothing has been announced from here yet.</p>
        ) : null}
        {board?.announcements.map((announcement) => (
          <Posted key={announcement.id} announcement={announcement} />
        ))}
      </section>
    </PageFrame>
  )
}

function Compose({ department, onPosted, onFailed }: {
  department: DepartmentId
  onPosted: () => Promise<void>
  onFailed: (error: AppError) => void
}): React.JSX.Element {
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [audience, setAudience] = useState<DepartmentId[]>([department])
  const [allDepartments, setAllDepartments] = useState(false)
  const [startsAt, setStartsAt] = useState(() => localInputDate(new Date()))
  const [endsAt, setEndsAt] = useState(() => localInputDate(new Date(Date.now() + 24 * 60 * 60 * 1000)))
  const [busy, setBusy] = useState(false)

  const toggle = (id: DepartmentId): void =>
    setAudience((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]
    )

  const duration = new Date(endsAt).getTime() - new Date(startsAt).getTime()
  const validWindow = Number.isFinite(duration) && duration > 0 && duration <= 2 * 24 * 60 * 60 * 1000 && new Date(endsAt).getTime() > Date.now()
  const ready = title.trim().length > 0 && body.trim().length > 0 &&
    (allDepartments || audience.length > 0) && validWindow

  const post = async (): Promise<void> => {
    setBusy(true)
    const result = await api.postAnnouncement({ sourceDepartment: department, title: title.trim(), body: body.trim(), audience: allDepartments ? [] : audience,
      allDepartments, startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() })
    setBusy(false)
    if (!result.ok) {
      onFailed(result.error)
      return
    }
    setTitle('')
    setBody('')
    setAudience([department])
    setAllDepartments(false)
    setStartsAt(localInputDate(new Date()))
    setEndsAt(localInputDate(new Date(Date.now() + 24 * 60 * 60 * 1000)))
    await onPosted()
  }

  return (
    <section className="ann-compose" aria-labelledby="ann-compose-heading">
      <h2 id="ann-compose-heading" className="ann-compose__heading">
        <Megaphone size={17} strokeWidth={1.9} aria-hidden /> New announcement
      </h2>

      <label className="ann-field">
        <span>Title</span>
        <input
          value={title}
          maxLength={ANNOUNCEMENT_TITLE_MAX}
          disabled={busy}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="What this is about"
        />
      </label>

      <label className="ann-field">
        <span>Announcement</span>
        <textarea
          value={body}
          rows={5}
          maxLength={ANNOUNCEMENT_BODY_MAX}
          disabled={busy}
          onChange={(event) => setBody(event.target.value)}
          placeholder="What the people it reaches need to know"
        />
      </label>

      <div className="ann-window">
        <label className="ann-field">
          <span>Start displaying</span>
          <input type="datetime-local" value={startsAt} disabled={busy}
            onChange={(event) => setStartsAt(event.target.value)} />
        </label>
        <label className="ann-field">
          <span>Stop displaying</span>
          <input type="datetime-local" value={endsAt} disabled={busy}
            onChange={(event) => setEndsAt(event.target.value)} />
        </label>
      </div>
      {!validWindow && <p className="ann-audience__warn">Display time must end in the future and last no more than 2 days.</p>}

      <fieldset className="ann-audience" disabled={busy}>
        <legend>
          <Users size={14} strokeWidth={2} aria-hidden /> Who sees this
        </legend>
        <label className={`ann-chip${allDepartments ? ' is-on' : ''}`}>
          <input type="checkbox" checked={allDepartments} onChange={(event) => setAllDepartments(event.target.checked)} />
          All departments
        </label>
        <div className="ann-audience__row">
          {DEPARTMENTS.map((candidate) => (
            <label key={candidate.id} className={`ann-chip${!allDepartments && audience.includes(candidate.id) ? ' is-on' : ''}`}>
              <input
                type="checkbox"
                checked={!allDepartments && audience.includes(candidate.id)}
                disabled={allDepartments}
                onChange={() => toggle(candidate.id)}
              />
              {candidate.name}
            </label>
          ))}
        </div>
        {!allDepartments && audience.length === 0 ? (
          <p className="ann-audience__warn">Choose at least one department.</p>
        ) : null}
      </fieldset>

      <Button
        variant="gold"
        icon={<Send size={15} strokeWidth={1.9} aria-hidden />}
        disabled={!ready || busy}
        onClick={() => void post()}
      >
        {busy ? 'Posting…' : 'Post announcement'}
      </Button>
    </section>
  )
}

function Posted({ announcement }: { announcement: Announcement }): React.JSX.Element {
  return (
    <article className="ann-card">
      <header className="ann-card__head">
        <h3>{announcement.title}</h3>
        <span className="ann-card__when mono">{when(announcement.postedAt)}</span>
      </header>
      <p className="ann-card__body">{announcement.body}</p>
      <footer className="ann-card__foot">
        <span className="ann-card__by">
          {announcement.postedByName}
          {announcement.postedByEmployeeCode ? <span className="mono"> · {announcement.postedByEmployeeCode}</span> : null}
        </span>
        <span className="ann-card__to">
          <Users size={13} strokeWidth={2} aria-hidden />
          {announcement.allDepartments ? 'All departments' : announcement.audience.map((id) => findDepartment(id)?.name ?? id).join(' · ')}
        </span>
      </footer>
      <p className="ann-card__schedule">Displays {when(announcement.startsAt)} – {when(announcement.endsAt)}</p>
    </article>
  )
}

function localInputDate(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

/**
 * The server sends UTC. This shows local time, because the person reading it is
 * standing in one place and "13:00Z" is not a time anybody here works at.
 */
function when(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  return at.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit'
  })
}
