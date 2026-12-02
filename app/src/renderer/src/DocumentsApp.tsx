import { DOCUMENT_STEPS } from '@shared/steps'
import type { StepId } from '@shared/types'
import { ToolShellProvider } from '@renderer/components/ToolShell'
import { useDocuments } from '@renderer/state/documents'
import { SettingsScreen } from '@renderer/screens/SettingsScreen'
import { DocSourcesScreen } from '@renderer/screens/documents/DocSourcesScreen'
import { DocMatchingScreen } from '@renderer/screens/documents/DocMatchingScreen'
import { DocReviewScreen } from '@renderer/screens/documents/DocReviewScreen'
import { DocSendingScreen } from '@renderer/screens/documents/DocSendingScreen'
import { DocResultsScreen } from '@renderer/screens/documents/DocResultsScreen'

/**
 * Document Mail Sender — the second tool, and the same seven steps.
 *
 * It brings its own store and its own screens, and supplies the rail through
 * `ToolShellProvider` so `AppShell` can draw it without knowing which tool it
 * is inside.
 *
 * The run-progress subscription is not here, for the same reason it is not in
 * `AttendanceApp`: this component unmounts the moment the operator goes back
 * to the HR page, and a listener that went with it would take the run's
 * progress with it. It lives at the root — see `App.tsx`.
 */
export function DocumentsApp(): React.JSX.Element {
  const screen = useDocuments((s) => s.screen)
  const progress = useDocuments((s) => s.progress)
  const goTo = useDocuments((s) => s.goTo)
  const employeeList = useDocuments((s) => s.employeeList)
  const folder = useDocuments((s) => s.folder)

  const detailFor = (id: StepId): string | undefined => {
    if (id === 'employee-list') return employeeList?.fileName
    if (id === 'pdf-folder') return folder?.path
    return undefined
  }

  return (
    <ToolShellProvider
      value={{
        name: 'Document Mail Sender',
        steps: DOCUMENT_STEPS,
        progress,
        screen,
        goTo,
        detailFor,
        // The mail-server settings are shared, and reachable from either tool.
        hasSettings: true
      }}
    >
      <Screen />
    </ToolShellProvider>
  )
}

function Screen(): React.JSX.Element {
  const screen = useDocuments((s) => s.screen)

  switch (screen) {
    case 'employee-list':
    case 'pdf-folder':
      return <DocSourcesScreen />
    case 'match':
      return <DocMatchingScreen />
    case 'review':
      return <DocReviewScreen />
    case 'send':
      return <DocSendingScreen />
    case 'results':
    case 'report':
      // Saving the report is an action on the results screen rather than a
      // screen of its own, exactly as it is in the attendance tool.
      return <DocResultsScreen />
    case 'settings':
      return <SettingsScreen />
  }
}
