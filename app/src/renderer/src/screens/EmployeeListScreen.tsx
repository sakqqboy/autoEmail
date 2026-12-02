import { AlertTriangle, Check, Folder, RefreshCw, XCircle } from 'lucide-react'
import { employeeKey, type Employee, type EmployeeImport, type ImportIssue } from '@shared/types'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner } from '@renderer/components/primitives'
import { useSession, type AttendanceDirectoryEmployee } from '@renderer/state/session'
import './EmployeeListScreen.css'

/**
 * Step 1 once a list has been read — what the file contained, and anything
 * wrong with it.
 *
 * Rows that failed validation are never silently dropped: the count, the row
 * number and the reason are all on screen, because a missing employee here is
 * a person who quietly does not get their report.
 */
export function EmployeeListScreen(): React.JSX.Element {
  const selection = useSession((s) => s.employeeList)
  const result = useSession((s) => s.employeeImport)
  const source = useSession((s) => s.employeeSource)
  const directoryEmployees = useSession((s) => s.directoryEmployees)
  const busy = useSession((s) => s.busy)
  const error = useSession((s) => s.error)
  const reload = useSession((s) => s.reloadEmployeeList)
  const reloadDirectory = useSession((s) => s.reloadEmployeeDirectory)
  const change = useSession((s) => s.chooseEmployeeList)
  const changeSource = useSession((s) => s.clearEmployeeList)
  const setSelected = useSession((s) => s.setDirectoryEmployeeSelected)
  const setAllSelected = useSession((s) => s.setAllDirectoryEmployeesSelected)
  const choosePdfFolder = useSession((s) => s.choosePdfFolder)
  const dismissError = useSession((s) => s.dismissError)

  const errors = result?.issues.filter((i) => i.severity === 'error') ?? []
  const warnings = result?.issues.filter((i) => i.severity === 'warning') ?? []
  const excluded = result ? result.totalRows - result.employees.length : 0
  const selectedKeys = new Set(result?.employees.map(employeeKey) ?? [])

  return (
    <AppShell
      title={source === 'directory' ? 'Choose Employees' : 'Employee List'}
      subtitle={
        source === 'directory' ? (
          <span className="mono">Employee Directory</span>
        ) : result ? (
          <span className="mono">
            {result.fileName}
            {result.sheetName ? ` · ${result.sheetName}` : ''}
          </span>
        ) : (
          selection?.fileName
        )
      }
      actions={
        source === 'directory' ? <>
          <Button
            size="sm"
            icon={<RefreshCw size={14} strokeWidth={1.9} aria-hidden />}
            onClick={reloadDirectory}
            disabled={busy !== null}
          >
            {busy === 'employee-list' ? 'Refreshing…' : 'Refresh directory'}
          </Button>
          <Button size="sm" onClick={changeSource} disabled={busy !== null}>Change source</Button>
        </> : <>
          <Button
            size="sm"
            icon={<RefreshCw size={14} strokeWidth={1.9} aria-hidden />}
            onClick={reload}
            disabled={busy !== null}
          >
            {busy === 'employee-list' ? 'Reading…' : 'Reload file'}
          </Button>
          <Button size="sm" onClick={change} disabled={busy !== null}>
            Change file
          </Button>
        </>
      }
    >
      {error ? (
        <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
      ) : null}

      {result ? (
        <>
          {source !== 'directory' ? <Summary result={result} excluded={excluded} warnings={warnings.length} /> : null}

          {errors.length > 0 ? <IssuePanel issues={errors} severity="error" /> : null}
          {warnings.length > 0 ? <IssuePanel issues={warnings} severity="warning" /> : null}

          <EmployeeTable employees={source === 'directory' ? directoryEmployees : result.employees}
            selectedKeys={source === 'directory' ? selectedKeys : null}
            onAll={() => setAllSelected(true)} onNone={() => setAllSelected(false)}
            onSelected={(employee, selected) => setSelected(employeeKey(employee), selected)} />

          <div className="el__footer">
            <p className="hint el__note">
              {source === 'directory'
                ? 'Your selection is remembered on this computer and used as next month’s default.'
                : 'This list is held in memory for this session only. Nothing is written to disk.'}
            </p>
            <Button
              variant="primary"
              icon={<Folder size={15} strokeWidth={1.9} aria-hidden />}
              disabled={result.employees.length === 0 || busy !== null}
              onClick={choosePdfFolder}
            >
              Select PDF Folder
            </Button>
          </div>
        </>
      ) : null}
    </AppShell>
  )
}

function Summary({
  result,
  excluded,
  warnings
}: {
  result: EmployeeImport
  excluded: number
  warnings: number
}): React.JSX.Element {
  return (
    <div className="el__summary">
      <div className="el__stat">
        <span className="label">Rows read</span>
        <span className="mono el__figure">{result.totalRows}</span>
      </div>
      <div className="el__divider" />
      <div className="el__stat">
        <span className="label">Ready to use</span>
        <span className="el__row">
          <span className="mono el__figure el__figure--ok">{result.employees.length}</span>
          <Check size={15} strokeWidth={2.4} className="el__icon el__icon--ok" aria-hidden />
        </span>
      </div>
      <div className="el__divider" />
      <div className="el__stat">
        <span className="label">Excluded</span>
        <span className="el__row">
          <span
            className={`mono el__figure ${excluded > 0 ? 'el__figure--bad' : 'el__figure--muted'}`}
          >
            {excluded}
          </span>
          {excluded > 0 ? (
            <XCircle size={15} strokeWidth={2} className="el__icon el__icon--bad" aria-hidden />
          ) : null}
        </span>
      </div>
      <div className="el__divider" />
      <div className="el__stat">
        <span className="label">Flagged</span>
        <span className="el__row">
          <span
            className={`mono el__figure ${warnings > 0 ? 'el__figure--warn' : 'el__figure--muted'}`}
          >
            {warnings}
          </span>
          {warnings > 0 ? (
            <AlertTriangle
              size={15}
              strokeWidth={2}
              className="el__icon el__icon--warn"
              aria-hidden
            />
          ) : null}
        </span>
      </div>
      <div className="el__divider" />
      <div className="el__stat el__stat--wide">
        <span className="label">Columns used</span>
        <span className="mono el__columns">
          {result.columns.employeeId} · {result.columns.email} · {result.columns.name}
        </span>
      </div>
    </div>
  )
}

function IssuePanel({
  issues,
  severity
}: {
  issues: ImportIssue[]
  severity: 'error' | 'warning'
}): React.JSX.Element {
  const isError = severity === 'error'
  const shown = issues.slice(0, 6)

  // One row can fail two checks at once — a missing ID and a bad email, say —
  // so the headline counts distinct rows, not issues. Otherwise it disagrees
  // with the Excluded figure in the summary strip above it.
  const rowCount = new Set(issues.map((i) => i.sourceRow)).size

  return (
    <details className={`el__panel el__panel--${severity}`}>
      <summary className="el__panel-summary">
        <span>{rowCount} {isError ? (rowCount === 1 ? 'data error' : 'data errors') : (rowCount === 1 ? 'warning' : 'warnings')}</span>
        <span className="el__panel-open">View details</span>
      </summary>
      {isError ? (
        <XCircle size={17} strokeWidth={1.9} className="el__panel-icon" aria-hidden />
      ) : (
        <AlertTriangle size={17} strokeWidth={1.9} className="el__panel-icon" aria-hidden />
      )}
      <div className="el__panel-body">
        <span className="el__panel-title">
          {isError
            ? `${rowCount} ${rowCount === 1 ? 'row was' : 'rows were'} excluded from the list`
            : `${rowCount} ${rowCount === 1 ? 'row needs' : 'rows need'} a second look`}
        </span>
        <div className="el__panel-list">
          {shown.map((issue, index) => (
            <span key={`${issue.sourceRow}-${issue.field}-${index}`} className="el__panel-item">
              <span className="mono el__panel-row">Row {issue.sourceRow}</span>
              {issue.message}
              {issue.value ? <span className="mono el__panel-value">{issue.value}</span> : null}
            </span>
          ))}
          {issues.length > shown.length ? (
            <span className="el__panel-more">…and {issues.length - shown.length} more</span>
          ) : null}
        </div>
        {isError ? (
          <span className="el__panel-fix">
            Correct the file in Excel, then choose Reload file.
          </span>
        ) : null}
      </div>
    </details>
  )
}

function EmployeeTable({ employees, selectedKeys, onSelected, onAll, onNone }: {
  employees: Array<Employee | AttendanceDirectoryEmployee>
  selectedKeys: ReadonlySet<string> | null
  onSelected: (employee: Employee, selected: boolean) => void
  onAll: () => void
  onNone: () => void
}): React.JSX.Element {
  return (
    <div className="el__table-card">
      {selectedKeys ? <div className="el__table-toolbar">
        <span><strong>{selectedKeys.size}</strong> of {employees.length} employees selected</span>
        <div className="el__directory-actions">
          <button type="button" onClick={onAll} disabled={selectedKeys.size === employees.length}>Select all</button>
          <button type="button" onClick={onNone} disabled={selectedKeys.size === 0}>Clear selection</button>
        </div>
      </div> : null}
      <div className="el__table-scroll">
        <table className="el__table">
          <thead>
            <tr>
              {selectedKeys ? <th className="el__col-select">Use</th> : null}
              {selectedKeys ? <>
                <th>Department</th>
                <th>Team</th>
                <th>Position</th>
                <th>Employee</th>
              </> : <>
                <th className="el__col-id">ID</th>
                <th className="el__col-first">First name</th>
                <th className="el__col-last">Last name</th>
              </>}
              <th>Email</th>
            </tr>
          </thead>
          <tbody>
            {employees.map((employee) => (
              <tr key={employeeKey(employee)} className={selectedKeys && !selectedKeys.has(employeeKey(employee)) ? 'is-unselected' : ''}>
                {selectedKeys ? <td className="el__select-cell"><input type="checkbox"
                  aria-label={`Select ${employee.fullName}`} checked={selectedKeys.has(employeeKey(employee))}
                  onChange={(event) => onSelected(employee, event.currentTarget.checked)} /></td> : null}
                {selectedKeys && 'department' in employee ? <>
                  <td>{employee.department}</td>
                  <td>{employee.team}</td>
                  <td>{employee.position}</td>
                  <td><strong className="el__strong">{employee.fullName}</strong><small className="mono el__employee-id">{employee.employeeId}</small></td>
                </> : <>
                <td className="mono el__strong">{employee.employeeId}</td>
                <td>{employee.firstName}</td>
                <td>{employee.lastName || <span className="el__muted">—</span>}</td>
                </>}
                <td className="mono selectable">{employee.email}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!selectedKeys ? <div className="el__table-foot">
        <span className="hint">
          {employees.length} {employees.length === 1 ? 'employee' : 'employees'} will be matched against the attendance PDFs
        </span>
      </div> : null}
    </div>
  )
}
