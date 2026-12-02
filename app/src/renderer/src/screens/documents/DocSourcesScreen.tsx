import { CheckCircle2, FileText, FolderOpen, Loader2, RefreshCw, Send, Users } from 'lucide-react'
import { employeeKey } from '@shared/types'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner } from '@renderer/components/primitives'
import { useDocuments } from '@renderer/state/documents'
import { DocFileGuide } from '@renderer/screens/documents/DocFileGuide'
import './documents.css'

/**
 * Steps 1 and 2 — the employee list and the folder of documents.
 *
 * The same two halves of the same question the attendance tool asks, and the
 * same answer: nothing is read here beyond what was chosen.
 */
export function DocSourcesScreen(): React.JSX.Element {
  const employeeList = useDocuments((s) => s.employeeList)
  const employeeImport = useDocuments((s) => s.employeeImport)
  const employeeSource = useDocuments((s) => s.employeeSource)
  const directoryEmployees = useDocuments((s) => s.directoryEmployees)
  const folder = useDocuments((s) => s.folder)
  const busy = useDocuments((s) => s.busy)
  const error = useDocuments((s) => s.error)
  const chooseEmployeeList = useDocuments((s) => s.chooseEmployeeList)
  const chooseEmployeeDirectory = useDocuments((s) => s.chooseEmployeeDirectory)
  const reloadEmployeeDirectory = useDocuments((s) => s.reloadEmployeeDirectory)
  const setDirectorySelected = useDocuments((s) => s.setDirectoryEmployeeSelected)
  const setAllDirectorySelected = useDocuments((s) => s.setAllDirectoryEmployeesSelected)
  const chooseFolder = useDocuments((s) => s.chooseFolder)
  const clearEmployeeList = useDocuments((s) => s.clearEmployeeList)
  const clearFolder = useDocuments((s) => s.clearFolder)
  const runMatch = useDocuments((s) => s.runMatch)
  const dismissError = useDocuments((s) => s.dismissError)

  const nothingChosen = !employeeImport && !folder
  const readable = employeeImport?.employees.length ?? 0
  const selectedKeys = new Set(employeeImport?.employees.map(employeeKey) ?? [])

  return (
    <AppShell title="Dashboard" subtitle="Send a document to each person on a list">
      {error ? (
        <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
      ) : null}

      {nothingChosen ? (
        <div className="intro">
          <span className="intro__mark">
            <Send size={26} strokeWidth={1.4} aria-hidden />
          </span>
          <div className="intro__text">
            <h2 className="intro__title">Send each person their own document</h2>
            <p className="intro__body">
              Choose the list of people and the folder holding their files. Files are matched
              by the name in the file name, and nothing is sent until you have seen the
              matches.
            </p>
          </div>
        </div>
      ) : null}

      <div className="sources">
        <div className="source">
          <div className="source__head">
            <span className="label">Step 1 · Employee list</span>
            {employeeList ? (
              <CheckCircle2 size={15} strokeWidth={2} className="source__tick" aria-hidden />
            ) : null}
          </div>

          {employeeList ? (
            <>
              <div className="source__chosen">
                <span className="source__icon">
                  <FileText size={16} strokeWidth={1.7} aria-hidden />
                </span>
                <span className="mono truncate source__path" title={employeeList.fileName}>
                  {employeeSource === 'directory' ? 'Employee Directory' : employeeList.fileName}
                </span>
              </div>
              <div className="source__foot">
                <span className="hint">
                  {readable} {readable === 1 ? 'person' : 'people'} read
                  {employeeImport && employeeImport.issues.length > 0
                    ? ` · ${employeeImport.issues.length} noted`
                    : ''}
                </span>
                <div className="source__links">
                  <button type="button" className="linkish" onClick={employeeSource === 'directory' ? reloadEmployeeDirectory : chooseEmployeeList}>
                    {employeeSource === 'directory' ? 'Refresh' : 'Change'}
                  </button>
                  <button
                    type="button"
                    className="linkish linkish--muted"
                    onClick={clearEmployeeList}
                  >
                    Clear
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="doc-source-actions">
              <Button
                variant="primary"
                attention={!employeeList}
                icon={
                  busy === 'employee-list' ? (
                    <Loader2 size={16} strokeWidth={1.9} className="spin" aria-hidden />
                  ) : (
                    <FileText size={16} strokeWidth={1.7} aria-hidden />
                  )
                }
                disabled={busy !== null}
                onClick={chooseEmployeeList}
              >
                {busy === 'employee-list' ? 'Opening…' : 'Select Employee List'}
              </Button>
              <Button icon={<Users size={16} strokeWidth={1.7} aria-hidden />} disabled={busy !== null}
                onClick={() => void chooseEmployeeDirectory()}>
                Use employee directory
              </Button>
              </div>
              <p className="hint source__hint">
                Excel .xlsx or .csv with a name and an email address. An employee ID
                column is used if there is one, and not needed if there is not.
              </p>
            </>
          )}
        </div>

        <div
          className={['source', folder?.pdfCount === 0 ? 'source--warn' : '']
            .filter(Boolean)
            .join(' ')}
        >
          <div className="source__head">
            <span className="label">Step 2 · Documents</span>
            {folder && folder.pdfCount > 0 ? (
              <CheckCircle2 size={15} strokeWidth={2} className="source__tick" aria-hidden />
            ) : null}
          </div>

          {folder ? (
            <>
              <div className="source__chosen">
                <span className="source__icon">
                  <FolderOpen size={16} strokeWidth={1.7} aria-hidden />
                </span>
                <span className="mono truncate source__path" title={folder.path}>
                  {folder.path}
                </span>
              </div>
              <div className="source__foot">
                <span className={folder.pdfCount === 0 ? 'source__warn' : 'hint'}>
                  {folder.pdfCount === 0
                    ? 'No files were found in this folder'
                    : `${folder.pdfCount} ${folder.pdfCount === 1 ? 'file' : 'files'} found`}
                </span>
                <div className="source__links">
                  <button type="button" className="linkish" onClick={chooseFolder}>
                    Change
                  </button>
                  <button type="button" className="linkish linkish--muted" onClick={clearFolder}>
                    Clear
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <Button
                variant={employeeList ? 'primary' : 'secondary'}
                attention={Boolean(employeeList && !folder)}
                attentionMessage="Click here"
                icon={
                  busy === 'folder' ? (
                    <Loader2 size={16} strokeWidth={1.9} className="spin" aria-hidden />
                  ) : (
                    <FolderOpen size={16} strokeWidth={1.7} aria-hidden />
                  )
                }
                disabled={!employeeList || busy !== null}
                onClick={chooseFolder}
              >
                {busy === 'folder' ? 'Opening…' : 'Select Documents Folder'}
              </Button>
              <p className="hint source__hint">
                {employeeList
                  ? 'Any file type. Only the folder itself is read — subfolders are ignored'
                  : 'Choose the employee list first.'}
              </p>
            </>
          )}
        </div>
      </div>

      {employeeSource === 'directory' && employeeImport ? <section className="doc-directory" aria-label="Employees from the system">
        <div className="doc-directory__toolbar">
          <span><strong>{selectedKeys.size}</strong> of {directoryEmployees.length} employees selected from the system</span>
          <div><button type="button" onClick={() => setAllDirectorySelected(true)} disabled={selectedKeys.size === directoryEmployees.length}>Select all</button>
            <button type="button" onClick={() => setAllDirectorySelected(false)} disabled={selectedKeys.size === 0}>Clear selection</button></div>
        </div>
        <div className="doc-directory__scroll"><table><thead><tr><th>Use</th><th>Department</th><th>Team</th><th>Position</th><th>Employee</th><th>Email</th></tr></thead>
          <tbody>{directoryEmployees.map((employee) => {
            const key = employeeKey(employee)
            const checked = selectedKeys.has(key)
            return <tr key={key} className={checked ? '' : 'is-unselected'}><td><input type="checkbox" checked={checked}
              aria-label={`Select ${employee.fullName}`} onChange={(event) => setDirectorySelected(key, event.currentTarget.checked)} /></td>
              <td>{employee.department}</td><td>{employee.team}</td><td>{employee.position}</td>
              <td><strong>{employee.fullName}</strong><small>{employee.employeeId || 'No employee ID'}</small></td><td className="mono">{employee.email}</td></tr>
          })}</tbody></table></div>
      </section> : null}

      <DocFileGuide openByDefault={!employeeList || !folder} />

      <div className="grow" />

      <div className="sources__footer">
        <p className="hint sources__note">
          Your files are only read. Nothing is renamed, moved, or deleted, and no copy is kept
          after you close the application.
        </p>
        <Button
          variant="primary"
          attention={Boolean(employeeList && folder && folder.pdfCount > 0)}
          attentionMessage="Check the information, then click here"
          disabled={!employeeList || !folder || folder.pdfCount === 0 || busy !== null}
          icon={<RefreshCw size={15} strokeWidth={1.9} aria-hidden />}
          onClick={runMatch}
        >
          {busy === 'match' ? 'Matching…' : 'Match Files to People'}
        </Button>
      </div>
    </AppShell>
  )
}
