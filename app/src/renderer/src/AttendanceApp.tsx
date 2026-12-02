import { STEPS } from '@shared/steps'
import type { StepId } from '@shared/types'
import { ToolShellProvider } from '@renderer/components/ToolShell'
import { useSession } from '@renderer/state/session'
import {
  AttendanceEmployeesScreen,
  AttendancePdfScreen,
  AttendancePeriodScreen
} from '@renderer/screens/AttendanceWorkflow'
import { ReviewScreen } from '@renderer/screens/ReviewScreen'
import { SettingsScreen } from '@renderer/screens/SettingsScreen'
import { SendingScreen } from '@renderer/screens/SendingScreen'
import { ResultsScreen } from '@renderer/screens/ResultsScreen'
import { ReportScreen } from '@renderer/screens/PlaceholderScreens'

/**
 * Attendance Mail Sender — the inner of TCF Connect's two levels of
 * navigation.
 *
 * This was the whole of `App.tsx` before the shell existed, and it is
 * unchanged: eight screens and one piece of state deciding which is on top.
 * What moved out is the run-progress subscription, which now lives at the
 * root — see the note there. It matters that it is not here: this component
 * unmounts the moment the operator goes back to the HR page, and a listener
 * that unmounted with it would take the run's progress with it.
 */
export function AttendanceApp(): React.JSX.Element {
  const screen = useSession((s) => s.screen)
  const progress = useSession((s) => s.progress)
  const goTo = useSession((s) => s.goTo)
  const period = useSession((s) => s.attendancePeriod)
  const selected = useSession((s) => s.employeeImport?.employees.length ?? 0)
  const pdfFolder = useSession((s) => s.pdfFolder)

  const detailFor = (id: StepId): string | undefined => {
    if (id === 'employee-list') return `${period.startDate} – ${period.endDate}`
    if (id === 'pdf-folder') return selected ? `${selected} selected` : undefined
    if (id === 'match') return pdfFolder ? `${pdfFolder.pdfCount} PDFs` : undefined
    return undefined
  }

  return (
    <ToolShellProvider
      value={{
        name: 'Attendance Mail Sender',
        steps: STEPS,
        progress,
        screen,
        goTo,
        detailFor,
        hasSettings: true
      }}
    >
      <Screen />
    </ToolShellProvider>
  )
}

function Screen(): React.JSX.Element {
  const screen = useSession((s) => s.screen)

  switch (screen) {
    case 'employee-list':
      return <AttendancePeriodScreen />
    case 'pdf-folder':
      return <AttendanceEmployeesScreen />
    case 'match':
      return <AttendancePdfScreen />
    case 'review':
      return <ReviewScreen />
    case 'send':
      return <SendingScreen />
    case 'results':
      return <ResultsScreen />
    case 'report':
      return <ReportScreen />
    case 'settings':
      return <SettingsScreen />
  }
}
