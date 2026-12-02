import type { StepId } from './types'

export interface StepDefinition {
  id: StepId
  /** 1-based position shown in the sidebar. */
  number: number
  label: string
}

/**
 * The seven steps, in order. The sidebar renders straight from this list.
 *
 * Document Mail Sender walks the same seven — the shapes of the two jobs are
 * identical once the matching rule is set aside — so it reuses this list with
 * two words changed. `DOCUMENT_STEPS` below is that list, not a second one:
 * a rail that could drift out of step with this one is a rail that will.
 */
export const STEPS: readonly StepDefinition[] = [
  { id: 'employee-list', number: 1, label: 'Select Period' },
  { id: 'pdf-folder', number: 2, label: 'Choose Employees' },
  { id: 'match', number: 3, label: 'Generate PDFs' },
  { id: 'review', number: 4, label: 'Email Summary' },
  { id: 'send', number: 5, label: 'Send All' },
  { id: 'results', number: 6, label: 'Review Results' },
  { id: 'report', number: 7, label: 'Save Report' }
] as const

/**
 * The same seven, worded for documents.
 *
 * Only the two that name a file type differ. Everything that reads a step —
 * `canEnterStep`, `currentStep`, `isStepDone` — reads the id, not the label,
 * so both rails are driven by exactly the same rules.
 */
export const DOCUMENT_STEPS: readonly StepDefinition[] = [
  { id: 'employee-list', number: 1, label: 'Select Employee List' },
  { id: 'pdf-folder', number: 2, label: 'Select Documents Folder' },
  { id: 'match', number: 3, label: 'Validate & Match' },
  { id: 'review', number: 4, label: 'Message & Review' },
  { id: 'send', number: 5, label: 'Send' },
  { id: 'results', number: 6, label: 'Review Results' },
  { id: 'report', number: 7, label: 'Save Report' }
] as const

export function stepNumber(id: StepId): number {
  return STEPS.findIndex((s) => s.id === id) + 1
}

/**
 * What the operator has finished so far. Each field is set by the phase that
 * implements it; the navigation rules below read only these flags.
 */
export interface Progress {
  hasEmployeeList: boolean
  hasPdfFolder: boolean
  hasMatched: boolean
  hasSent: boolean
}

export const NO_PROGRESS: Progress = {
  hasEmployeeList: false,
  hasPdfFolder: false,
  hasMatched: false,
  hasSent: false
}

/**
 * Whether a step can be opened yet.
 *
 * The rule is deliberately strict in one direction: a later step never becomes
 * reachable by accident, because reaching "Send" without having matched is how
 * the wrong PDF ends up attached to the wrong person.
 */
export function canEnterStep(step: StepId, progress: Progress): boolean {
  switch (step) {
    case 'employee-list':
      return true
    case 'pdf-folder':
      return progress.hasEmployeeList
    case 'match':
      return progress.hasEmployeeList && progress.hasPdfFolder
    case 'review':
      return progress.hasMatched
    case 'send':
      return progress.hasMatched
    case 'results':
      return progress.hasSent
    case 'report':
      return progress.hasSent
  }
}

/** The furthest step the operator can currently open. Drives the sidebar. */
export function currentStep(progress: Progress): StepId {
  if (progress.hasSent) return 'results'
  if (progress.hasMatched) return 'review'
  if (progress.hasEmployeeList && progress.hasPdfFolder) return 'match'
  if (progress.hasEmployeeList) return 'pdf-folder'
  return 'employee-list'
}

/** A step is "done" once the operator has moved past it. */
export function isStepDone(step: StepId, progress: Progress): boolean {
  switch (step) {
    case 'employee-list':
      return progress.hasEmployeeList
    case 'pdf-folder':
      return progress.hasPdfFolder
    case 'match':
      return progress.hasMatched
    case 'review':
      return progress.hasSent
    case 'send':
      return progress.hasSent
    case 'results':
    case 'report':
      return false
  }
}
