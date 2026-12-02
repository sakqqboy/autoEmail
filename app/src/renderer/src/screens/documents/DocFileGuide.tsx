import { SAMPLE_EMPLOYEES, SAMPLE_HEADERS } from '@shared/sample'
import './documents.css'

/**
 * What the two files have to look like for this tool.
 *
 * The same idea as `FileGuide.tsx` on the attendance dashboard, and a
 * different second half: there the file name has to start with the employee
 * ID, here it has to name the person. The examples are the client's own, and
 * `tests/documents.test.ts` runs every one of them through the real matcher —
 * so what is drawn here is a set of cases the program has been shown to accept
 * and refuse, not a description of what it is meant to do.
 */

/** The shapes the client said the file names actually come in. */
const ACCEPTED: { name: string; why: string }[] = [
  { name: 'Surasak_nakngam.pdf', why: 'first and last name' },
  { name: 'Surasaknakngam.pdf', why: 'run together' },
  { name: 'surasak nakngam.pdf', why: 'spaced, any case' },
  { name: '5002_surasak.pdf', why: 'employee ID and first name' }
]

const REFUSED: { name: string; why: string }[] = [
  { name: 'surasak.pdf', why: 'if a second Surasak is on the list, this goes to neither' },
  { name: '5002.pdf', why: 'an ID with no name is not enough' },
  { name: 'payslip_august.pdf', why: 'names nobody on the list' }
]

export function DocFileGuide({
  openByDefault
}: {
  openByDefault: boolean
}): React.JSX.Element {
  return (
    <details className="fg" open={openByDefault}>
      <summary className="fg__summary">
        <span className="fg__summary-text">What the two files should look like</span>
        <span className="fg__summary-hint hint">
          The employee list, and how the documents have to be named
        </span>
      </summary>

      <div className="fg__body">
        <section className="fg__panel">
          <h3 className="fg__title">Employee list</h3>
          <p className="fg__lede">
            A name and an email address, in any order, on the first sheet. The usual column
            spellings are recognised.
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
            <strong>The employee ID column is optional here.</strong> This tool matches on the
            person&rsquo;s name; an ID is used as extra evidence when the file has one. The
            attendance sender does need it, so a list that has one works for both.
          </p>
        </section>

        <section className="fg__panel">
          <h3 className="fg__title">Document file names</h3>
          <p className="fg__lede">
            Name the file after the person. Upper and lower case do not matter, and anything
            else in the name is ignored.
          </p>

          <ul className="dg__examples">
            {ACCEPTED.map((example) => (
              <li key={example.name} className="dg__example dg__example--ok">
                <span className="mono truncate dg__example-name">{example.name}</span>
                <span className="dg__example-why">{example.why}</span>
              </li>
            ))}
          </ul>

          <p className="fg__note hint">
            Where two people could fit the same file, <strong>neither</strong> is sent it. The
            matching screen says who it could have been so you can rename it.
          </p>

          <ul className="dg__examples dg__examples--refused">
            {REFUSED.map((example) => (
              <li key={example.name} className="dg__example dg__example--no">
                <span className="mono truncate dg__example-name">{example.name}</span>
                <span className="dg__example-why">{example.why}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </details>
  )
}
