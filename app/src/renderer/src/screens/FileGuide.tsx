import { useState } from 'react'
import { Check, Download, FolderOpen, Loader2, X } from 'lucide-react'
import {
  FILENAME_RULES,
  REJECTED_FILENAMES,
  SAMPLE_EMPLOYEES,
  SAMPLE_FILENAME_PARTS,
  SAMPLE_HEADERS
} from '@shared/sample'
import { Button } from '@renderer/components/Button'
import './FileGuide.css'

/**
 * What the two files have to look like, shown where they are chosen.
 *
 * Everything here is drawn from `shared/sample.ts`, which is the same data the
 * downloadable workbook is written from and which `tests/sample.test.ts` runs
 * through the real importer and the real matcher. So the example on this
 * screen is not a description of the rules — it is a case the program has
 * actually been shown to accept.
 *
 * It is a `<details>` rather than a panel with a state hook: open on arrival,
 * because the first run is when it is needed, and shut with one click by
 * somebody who has done this before. The browser remembers nothing, which is
 * correct — this application deliberately keeps no preferences of that kind.
 */
export function FileGuide({ openByDefault }: { openByDefault: boolean }): React.JSX.Element {
  /*
   * `open` is passed, not held in state, and that is deliberate. React writes
   * a DOM attribute only when the prop's value *changes* between renders, so
   * this opens on arrival, shuts itself the moment both files are chosen — and
   * an operator who then opens it again keeps it open, because the prop has
   * been false on every render since and React never touches it.
   */
  return (
    <details className="fg" open={openByDefault}>
      <summary className="fg__summary">
        <span className="fg__summary-text">Employee source and attendance PDFs</span>
        <span className="fg__summary-hint hint">
          Excel format when uploading, and how the PDFs have to be named
        </span>
      </summary>

      <div className="fg__body">
        <ListExample />
        <NamingExample />
      </div>
    </details>
  )
}

/* -------------------------------------------------------------------------
 * The employee list
 * ---------------------------------------------------------------------- */

function ListExample(): React.JSX.Element {
  return (
    <section className="fg__panel">
      <h3 className="fg__title">Uploaded .xlsx employee list</h3>
      <p className="fg__lede">
        Three columns, in any order, on the first sheet. Other column names are recognised too
        — an existing list rarely has to be rewritten.
      </p>

      <table className="fg__table">
        <thead>
          <tr>
            <th>{SAMPLE_HEADERS.employeeId}</th>
            <th>{SAMPLE_HEADERS.email}</th>
            <th>{SAMPLE_HEADERS.name}</th>
          </tr>
        </thead>
        <tbody>
          {SAMPLE_EMPLOYEES.map((employee) => (
            <tr key={employee.employeeId}>
              <td className="mono">{employee.employeeId}</td>
              <td className="mono truncate">{employee.email}</td>
              <td>{employee.name}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className="fg__note hint">
        One <code>Name</code> column, not two — the first and last name are taken from it, and
        any Mr. / Ms. / นาย in front is dropped.
      </p>

      <DownloadTemplate />
    </section>
  )
}

/**
 * Writes the blank workbook wherever the operator points the save dialog.
 *
 * The outcome is shown here rather than in the shared error banner: a save
 * that was cancelled is not an error, and a save that worked is worth a link
 * to the file rather than a message that disappears.
 */
function DownloadTemplate(): React.JSX.Element {
  const [state, setState] = useState<
    | { kind: 'idle' }
    | { kind: 'saving' }
    | { kind: 'saved'; path: string }
    | { kind: 'failed'; message: string }
  >({ kind: 'idle' })

  const save = async (): Promise<void> => {
    setState({ kind: 'saving' })
    const result = await window.api.saveEmployeeListTemplate()

    if (!result.ok) {
      setState({ kind: 'failed', message: result.error.message })
      return
    }
    if (result.value.canceled) {
      setState({ kind: 'idle' })
      return
    }
    setState({ kind: 'saved', path: result.value.path })
  }

  return (
    <div className="fg__download">
      <Button
        variant="secondary"
        size="sm"
        icon={
          state.kind === 'saving' ? (
            <Loader2 size={14} strokeWidth={1.9} className="spin" aria-hidden />
          ) : (
            <Download size={14} strokeWidth={1.9} aria-hidden />
          )
        }
        disabled={state.kind === 'saving'}
        onClick={() => void save()}
      >
        {state.kind === 'saving' ? 'Saving…' : 'Download blank template'}
      </Button>

      {state.kind === 'saved' ? (
        <span className="fg__saved">
          <Check size={13} strokeWidth={2.4} aria-hidden />
          Saved
          <button
            type="button"
            className="linkish"
            onClick={() => void window.api.revealInFolder(state.path)}
          >
            <FolderOpen size={12} strokeWidth={1.9} aria-hidden />
            Show in folder
          </button>
        </span>
      ) : null}

      {state.kind === 'failed' ? (
        <span className="fg__failed">
          <X size={13} strokeWidth={2.4} aria-hidden />
          {state.message}
        </span>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------
 * The PDF file names
 * ---------------------------------------------------------------------- */

function NamingExample(): React.JSX.Element {
  return (
    <section className="fg__panel">
      <h3 className="fg__title">Attendance PDF file names</h3>
      <p className="fg__lede">
        The file name is the only thing that decides who a PDF belongs to. Nothing inside the
        PDF is read.
      </p>

      {/*
        Colour carries the mapping rather than a label stacked under each
        piece: the first attempt did stack them, and "Employee ID" is wider
        than the `TH1001` it sat under, so the labels ran into each other.
        The legend below repeats the colours, and so do the rule bullets.
      */}
      <div className="fg__name mono">
        {SAMPLE_FILENAME_PARTS.map((part) => (
          <span key={part.kind} className={`fg__part fg__part--${part.kind}`}>
            {part.text}
          </span>
        ))}
      </div>

      <ul className="fg__legend">
        {SAMPLE_FILENAME_PARTS.filter((part) => part.label !== '').map((part) => (
          <li key={part.kind} className={`fg__key fg__key--${part.kind}`}>
            {part.label}
          </li>
        ))}
      </ul>

      <ul className="fg__rules">
        {FILENAME_RULES.map((rule) => (
          <li key={rule.text} className={`fg__rule fg__rule--${rule.about}`}>
            {rule.text}
          </li>
        ))}
      </ul>

      <details className="fg__rejected">
        <summary>Names that will not match</summary>
        <ul>
          {REJECTED_FILENAMES.map((rejected) => (
            <li key={rejected.fileName}>
              <span className="mono truncate fg__rejected-name">{rejected.fileName}</span>
              <span className="fg__rejected-why">{rejected.why}</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
