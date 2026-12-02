import { createContext, useContext, type ReactNode } from 'react'
import type { StepDefinition, Progress } from '@shared/steps'
import type { ScreenId, StepId } from '@shared/types'

/**
 * What `AppShell` needs to know to draw the rail, supplied by whichever tool
 * is open.
 *
 * The rail was hard-wired to Attendance Mail Sender's store when it was the
 * only tool. Document Mail Sender walks the same seven steps with two of them
 * worded differently and a different store behind them, so the shell asks for
 * this instead of reaching into one particular store.
 *
 * A context rather than a prop on every screen: `AppShell` is called from
 * thirteen screens across the two tools, none of which have any business
 * knowing what the rail says.
 */
export interface ToolShellValue {
  /** The tool's own name, in the brand block. */
  name: string
  steps: readonly StepDefinition[]
  progress: Progress
  screen: ScreenId
  goTo: (screen: ScreenId) => void
  /** The line under a step — the chosen file, the chosen folder. */
  detailFor: (step: StepId) => string | undefined
  /** Whether this tool has a settings screen of its own in the rail. */
  hasSettings: boolean
}

const ToolShellContext = createContext<ToolShellValue | null>(null)

export function ToolShellProvider({
  value,
  children
}: {
  value: ToolShellValue
  children: ReactNode
}): React.JSX.Element {
  return <ToolShellContext.Provider value={value}>{children}</ToolShellContext.Provider>
}

/**
 * Throws rather than falling back.
 *
 * A missing provider means a screen is being rendered outside its tool, and a
 * rail quietly showing the wrong tool's progress is worse than a crash in
 * development.
 */
export function useToolShell(): ToolShellValue {
  const value = useContext(ToolShellContext)
  if (!value) {
    throw new Error('A tool screen was rendered outside its ToolShellProvider.')
  }
  return value
}
