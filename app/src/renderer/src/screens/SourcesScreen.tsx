import { CheckCircle2, FileText, Folder, Loader2, Mail, RefreshCw, Users } from 'lucide-react'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner } from '@renderer/components/primitives'
import { FileGuide } from '@renderer/screens/FileGuide'
import { useSession } from '@renderer/state/session'
import './SourcesScreen.css'

/**
 * Steps 1 and 2 — choosing the employee list and the folder of attendance
 * PDFs. Both live on one screen because they are two halves of the same
 * question: what are we working from?
 *
 * Nothing here reads the files. Parsing the list is Phase 4 and scanning the
 * PDFs is Phase 5; this screen only establishes what was chosen.
 */
export function SourcesScreen(): React.JSX.Element {
  const employeeList = useSession((s) => s.employeeList)
  const employeeImport = useSession((s) => s.employeeImport)
  const employeeSource = useSession((s) => s.employeeSource)
  const pdfFolder = useSession((s) => s.pdfFolder)
  const busy = useSession((s) => s.busy)
  const error = useSession((s) => s.error)
  const chooseEmployeeList = useSession((s) => s.chooseEmployeeList)
  const chooseEmployeeDirectory = useSession((s) => s.chooseEmployeeDirectory)
  const choosePdfFolder = useSession((s) => s.choosePdfFolder)
  const clearEmployeeList = useSession((s) => s.clearEmployeeList)
  const clearPdfFolder = useSession((s) => s.clearPdfFolder)
  const runMatch = useSession((s) => s.runMatch)
  const dismissError = useSession((s) => s.dismissError)

  const nothingChosen = !employeeImport && !pdfFolder

  return (
    <AppShell title="" hideHeader>
      {error ? (
        <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
      ) : null}

      {nothingChosen ? <Intro /> : null}

      <div className="sources">
        <SourceCard
          step="Step 1 · Employee list"
          icon={<FileText size={16} strokeWidth={1.7} aria-hidden />}
          chosen={
            employeeSource === 'directory'
              ? {
                  primary: 'Employee Directory',
                  secondary: `${employeeImport?.employees.length ?? 0} employees selected`
                }
              : employeeList
              ? {
                  primary: employeeList.fileName,
                  secondary: `${formatSize(employeeList.size)} · not read yet`
                }
              : null
          }
          emptyLabel="Upload .xlsx"
          emptyHint="Choose one source: upload an Excel file or use all active employees from the system"
          busy={busy === 'employee-list'}
          onChoose={chooseEmployeeList}
          alternateLabel="Use employee directory"
          alternateIcon={<Users size={16} strokeWidth={1.7} aria-hidden />}
          onAlternate={chooseEmployeeDirectory}
          onClear={clearEmployeeList}
        />

        <SourceCard
          step="Step 2 · Attendance PDFs"
          icon={<Folder size={16} strokeWidth={1.7} aria-hidden />}
          chosen={
            pdfFolder
              ? {
                  primary: pdfFolder.path,
                  secondary:
                    pdfFolder.pdfCount === 0
                      ? 'No PDF files were found in this folder'
                      : `${pdfFolder.pdfCount} PDF ${pdfFolder.pdfCount === 1 ? 'file' : 'files'} found`
                }
              : null
          }
          emptyLabel="Select PDF Folder"
          emptyHint="Only files in the folder itself are read — subfolders are ignored"
          busy={busy === 'pdf-folder'}
          disabled={!employeeImport || employeeImport.employees.length === 0}
          onChoose={choosePdfFolder}
          onClear={clearPdfFolder}
          warn={pdfFolder?.pdfCount === 0}
        />
      </div>

      {/* What the two files have to look like. Below the choices rather than
          above them, so somebody who already knows reaches the buttons first
          and the answer is still on the page when they do not. It folds itself
          away once both files are chosen — by then it has been read, and the
          Validate & Match button is what the screen is for. */}
      <FileGuide openByDefault={!employeeImport || !pdfFolder} />

      <div className="grow" />

      <div className="sources__footer">
        <p className="hint sources__note">
          Your source data is only read. Nothing is renamed, moved, or deleted, and no copy is kept
          after you close the application.
        </p>
        <Button
          variant="primary"
          disabled={!employeeImport || employeeImport.employees.length === 0 || !pdfFolder || pdfFolder.pdfCount === 0 || busy !== null}
          icon={<RefreshCw size={15} strokeWidth={1.9} aria-hidden />}
          onClick={runMatch}
        >
          {busy === 'match' ? 'Matching…' : 'Validate & Match'}
        </Button>
      </div>
    </AppShell>
  )
}

function Intro(): React.JSX.Element {
  return (
    <div className="intro">
      <span className="intro__mark">
        <Mail size={26} strokeWidth={1.4} aria-hidden />
      </span>
      <div className="intro__text">
        <h2 className="intro__title">Send attendance reports to your employees</h2>
        <p className="intro__body">
          Start by choosing an employee source and the folder holding this period&rsquo;s
          attendance PDFs. Nothing is sent until you have reviewed every match.
        </p>
      </div>
    </div>
  )
}

interface Chosen {
  primary: string
  secondary: string
}

function SourceCard({
  step,
  icon,
  chosen,
  emptyLabel,
  emptyHint,
  busy,
  disabled = false,
  warn = false,
  alternateLabel,
  alternateIcon,
  onChoose,
  onAlternate,
  onClear
}: {
  step: string
  icon: React.ReactNode
  chosen: Chosen | null
  emptyLabel: string
  emptyHint: string
  busy: boolean
  disabled?: boolean
  warn?: boolean
  alternateLabel?: string
  alternateIcon?: React.ReactNode
  onChoose: () => void
  onAlternate?: () => void
  onClear: () => void
}): React.JSX.Element {
  return (
    <div className={['source', warn ? 'source--warn' : ''].filter(Boolean).join(' ')}>
      <div className="source__head">
        <span className="label">{step}</span>
        {chosen && !warn ? (
          <CheckCircle2 size={15} strokeWidth={2} className="source__tick" aria-hidden />
        ) : null}
      </div>

      {chosen ? (
        <>
          <div className="source__chosen">
            <span className="source__icon">{icon}</span>
            <span className="mono truncate source__path" title={chosen.primary}>
              {chosen.primary}
            </span>
          </div>
          <div className="source__foot">
            <span className={warn ? 'source__warn' : 'hint'}>{chosen.secondary}</span>
            <div className="source__links">
              <button type="button" className="linkish" onClick={onChoose}>
                Change
              </button>
              <button type="button" className="linkish linkish--muted" onClick={onClear}>
                Clear
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="source__choices">
          <Button
            variant={disabled ? 'secondary' : 'primary'}
            icon={
              busy ? (
                <Loader2 size={16} strokeWidth={1.9} className="spin" aria-hidden />
              ) : (
                icon
              )
            }
            disabled={disabled || busy}
            onClick={onChoose}
          >
            {busy ? 'Opening…' : emptyLabel}
          </Button>
          {alternateLabel && onAlternate ? <Button
            variant="secondary"
            icon={alternateIcon}
            disabled={disabled || busy}
            onClick={onAlternate}
          >
            {alternateLabel}
          </Button> : null}
          </div>
          <p className="hint source__hint">
            {disabled ? 'Choose the employee list first.' : emptyHint}
          </p>
        </>
      )}
    </div>
  )
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
