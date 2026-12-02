import { isProgramVisible } from '@shared/appControl'
import { create } from 'zustand'
import type { DepartmentDefinition, DepartmentId, ModuleId, ProgramOrigin } from '@shared/departments'
import { findDepartment, findModule, openedFromDepartment, programOrigin } from '@shared/departments'
import { useAppControl } from './appControl'

/**
 * Where in TCF Connect the operator is standing.
 *
 * This is the outer of two levels of navigation, and it is kept apart from
 * `session.ts` on purpose. `session.ts` owns one thing — a sending run and
 * everything leading up to it — and it is the store the seven steps read from.
 * Putting "which department am I looking at" in there would mean the home
 * screen and the send screen shared a store, and the next person to reset the
 * session on navigation would silently throw away a run.
 *
 * Which is the important property here: **leaving a module discards nothing.**
 * The session store and the main process's record of who has already been sent
 * both live as long as the window does, so going back to the home screen and
 * returning finds the run exactly where it was, still running if it was
 * running. That is why there is no "are you sure" on the way out — there is
 * nothing to be sure about. Closing the window is the departure that costs
 * something, and `main/index.ts` guards that one.
 */
export type Route =
  | { kind: 'home' }
  | { kind: 'department'; department: DepartmentId }
  | {
      kind: 'module'
      department: DepartmentId
      module: ModuleId
      /** The actual doorway used to enter the program, so Back retraces it. */
      origin: ProgramOrigin
    }

interface NavigationState {
  route: Route
  goHome: () => void
  openDepartment: (department: DepartmentId) => void
  openModule: (module: ModuleId) => void
  /** Back out of a tool, to the screen it was opened from. */
  closeModule: () => void
}

export const useNavigation = create<NavigationState>((set, get) => ({
  route: { kind: 'home' },

  goHome: () => set({ route: { kind: 'home' } }),

  openDepartment: (department) => set({ route: { kind: 'department', department } }),

  openModule: (module) => {
    const definition = findModule(module)
    if (!definition || !useAppControl.getState().loaded || !isProgramVisible(definition, useAppControl.getState())) return
    // Where the operator is standing, not who owns the program — see
    // `openedFromDepartment` in shared for the bug that distinction fixes.
    const route = get().route
    const standingOn = route.kind === 'department' ? route.department : null
    const origin = route.kind === 'module' ? route.origin : programOrigin(definition.id, standingOn)
    set({
      route: {
        kind: 'module',
        department: openedFromDepartment(definition.id, standingOn),
        module,
        origin
      }
    })
  },

  closeModule: () => {
    const { route } = get()
    if (route.kind !== 'module') return
    set({ route: route.origin.kind === 'home'
      ? { kind: 'home' }
      : { kind: 'department', department: route.origin.department } })
  }
}))

/**
 * The department the open tool was reached from — what its back button says,
 * and where that button goes.
 *
 * Every screen inside a tool needs this and none of them may guess it. Two were
 * guessing: `EmployeeDirectoryScreen` said "HR" and `EmailSignatureScreen` said
 * "IT", both hard-coded, both wrong the moment the program was opened from the
 * other department that lists it.
 */
export function useModuleDepartment(): DepartmentDefinition | undefined {
  const route = useNavigation((state) => state.route)
  return route.kind === 'module' ? findDepartment(route.department) : undefined
}

/** The word on a program's Back button, derived from the doorway it used. */
export function useModuleBackLabel(): string {
  const route = useNavigation((state) => state.route)
  if (route.kind !== 'module') return 'Back'
  if (route.origin.kind === 'home') return 'Home'
  return findDepartment(route.origin.department)?.name ?? 'Back'
}
