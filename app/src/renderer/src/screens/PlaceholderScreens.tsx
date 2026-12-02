import { AppShell } from '@renderer/components/AppShell'
import { NotYetBuilt } from '@renderer/components/primitives'

/**
 * Screens that later phases fill in.
 *
 * They render the real shell — the rail, the header, the step state — so the
 * navigation is genuinely exercised, and they say plainly which phase builds
 * them rather than pretending to be finished.
 */

export function ReportScreen(): React.JSX.Element {
  return (
    <AppShell title="Save Report">
      <NotYetBuilt title="Reporting is not built yet" phase="Phase 10">
        Saving a report will stay entirely optional, and you will choose where it goes. Nothing
        is ever written automatically.
      </NotYetBuilt>
    </AppShell>
  )
}

