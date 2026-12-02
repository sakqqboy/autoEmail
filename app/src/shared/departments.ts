/**
 * The departments TCF Connect opens onto, and the tools inside each.
 *
 * TCF Connect is a shell. It does not do the work itself — it is the front
 * door to whatever the departments need, and Attendance Mail Sender is simply
 * the first tool to arrive behind it. Adding the second one is adding an entry
 * to `MODULES` and a screen to render for it; nothing else in this file has to
 * change, and nothing outside it hard-codes the list.
 *
 * Two programs are generated per department rather than written out — the
 * stores program (`asset-*`) and the announcement program (`announcement-*`) —
 * so a department added to `DEPARTMENTS` arrives with both already in place.
 *
 * `audience` is the split the customer works in: `internal` is what a
 * department uses for its own work, `service` is what it opens to requests
 * from the other departments.
 *
 * This lives in `shared/` for the same reason `steps.ts` does: it is a
 * vocabulary, not behaviour. It imports nothing, so a unit test can assert the
 * catalogue is coherent without booting Electron or React.
 *
 * Deliberately not here: the badge artwork. Those are renderer assets and the
 * main process has no business importing a PNG, so the interface maps a
 * department id to its picture on its own side of the bridge.
 */

export type DepartmentId = 'accounting' | 'audit' | 'hr' | 'it' | 'legal' | 'ma'

/**
 * The stores program every department has, one per department.
 *
 * It is not written out per department anywhere: the ids, the names and the
 * entries in `MODULES` are all derived from `DEPARTMENTS`, so a department
 * added to the catalogue arrives with its own stores program already in place.
 */
export type AssetModuleId = `asset-${DepartmentId}`

/**
 * The announcement program every department has, one per department.
 *
 * Generated from `DEPARTMENTS` for exactly the reason the stores program is:
 * every department sends its own announcements, and writing five near-identical
 * entries by hand is five places for a new department to be forgotten. This
 * replaced a single hand-written `hr-announcement`, which was the only one of
 * the five that existed.
 */
export type AnnouncementModuleId = `announcement-${DepartmentId}`

export type ModuleId =
  | 'employee-directory'
  | 'attendance-mail-sender'
  | 'time-attendance'
  | 'document-mail-sender'
  | 'email-signature'
  | 'it-issue-report'
  | 'configuration-reminders'
  | 'network-monitor'
  | 'new-employee-email'
  | 'pc-setup'
  | 'new-employee-computers'
  | 'app-control'
  | 'reset-email-password'
  | AssetModuleId
  | AnnouncementModuleId

export interface DepartmentDefinition {
  id: DepartmentId
  /** False for departments that request stock but do not operate a store. */
  ownsStock?: boolean
  /** Matches the word on the badge, so the picture and the text agree. */
  name: string
  /**
   * The department spelled out, for the moment the home screen blows its badge
   * up on the way in. `name` has to fit on a card and match the word printed on
   * the badge, which leaves it as an abbreviation for three of the five; this
   * is what those abbreviations stand for.
   *
   * Required rather than optional, and equal to `name` for the two departments
   * whose name is already the whole thing. A department that adds itself to the
   * catalogue should have to say which it is, rather than silently inheriting a
   * fallback nobody looked at.
   */
  fullName: string
  /** One line under the name on the home screen. */
  tagline: string
}

/**
 * `planned` is a tool that has been agreed on and not built.
 *
 * It is listed, and it opens — onto a screen that says plainly it is not
 * finished. That is the same choice `PlaceholderScreens.tsx` makes for the
 * unbuilt steps: a menu that hides what is coming teaches nobody anything, and
 * a dead entry that cannot be clicked reads as a fault in the program rather
 * than as work still to do.
 */
export type ModuleStatus = 'ready' | 'planned'
export type ModuleAudience = 'internal' | 'service'

export interface ModuleDefinition {
  id: ModuleId
  department: DepartmentId
  name: string
  /** What the tool does, in the operator's terms. */
  summary: string
  status: ModuleStatus
  /**
   * Internal programs are visible only to people assigned to this department.
   * Service programs are the department's front door for everybody. Requests
   * for another department's stock remain available through the Requests panel.
   */
  audience: ModuleAudience
  /** A personal tool opened from the account menu rather than department cards. */
  placement?: 'profile'
  /**
   * Other departments whose page this program also appears on.
   *
   * `department` stays the one that owns it — the home screen counts a
   * department's programs by that, and a tool belongs to whoever asked for it.
   * `alsoIn` is the second door, for a program two departments genuinely do
   * their own work in: the three HR tools listed below are also IT's, so IT's
   * page carries them. An internal program listed here is still internal, so
   * it reaches members of that department and nobody else.
   *
   * This used to read "IT administers every program in the building, so all of
   * them carry `alsoIn: ['it']`", and a test enforced it. The customer set out
   * the catalogue department by department on 22 Sep 2026 and IT's list is
   * five programs, not every program: IT has its own announcement, so HR's does
   * not belong on its page, and no department's stores program belongs there
   * either. `alsoIn` is now a statement about one program, not a rule about a
   * department.
   */
  alsoIn?: readonly DepartmentId[]
  /**
   * A program every department has, shown above its categories and left out of
   * them. There are two: the stores program and the announcement program, both
   * generated from `DEPARTMENTS` rather than written out.
   *
   * The categories on a department page are the operator's own arrangement,
   * and a program that is on every page is not theirs to file away — there
   * would be no way back to it if they did. `DepartmentScreen` pins these and
   * the Manage editor does not list them.
   *
   * It is also what `hasModules` means by "of its own": a department that has
   * only the two generated programs has nothing behind it yet, and counting
   * them would make all five departments look equally furnished.
   */
  pinned?: boolean
}

/** Home screen order. Alphabetical, which is also the order on the sheet. */
export const DEPARTMENTS: readonly DepartmentDefinition[] = [
  {
    id: 'accounting',
    name: 'Accounting',
    fullName: 'Accounting',
    tagline: 'Books, payments and financial reporting'
  },
  {
    id: 'audit',
    name: 'Audit',
    fullName: 'Audit',
    tagline: 'Audit, assurance and financial review',
    ownsStock: false
  },
  {
    id: 'hr',
    name: 'HR',
    fullName: 'Human Resource Management',
    tagline: 'People, attendance and announcements'
  },
  {
    id: 'it',
    name: 'IT',
    fullName: 'Information Technology',
    tagline: 'Systems, accounts and support'
  },
  {
    id: 'legal',
    name: 'Legal',
    fullName: 'Legal',
    tagline: 'Contracts, compliance and filings'
  },
  {
    id: 'ma',
    name: 'M & A',
    fullName: 'Mergers & Acquisitions',
    tagline: 'Mergers, acquisitions and due diligence'
  }
] as const

/**
 * A department's name as a program wears it, e.g. `IT`, `M&A`.
 *
 * `M & A` is spaced out on its badge because that is how the badge is printed;
 * its programs are `M&A ASSET` and `M&A Announcement`, the short form the home
 * screen already uses. Nothing else in the catalogue has a space around an
 * ampersand, so this touches one department and reads the same for the other
 * four.
 */
function programPrefix(department: DepartmentDefinition): string {
  return department.name.replace(/\s*&\s*/g, '&')
}

/** The stores program of one department, e.g. `IT ASSET`. */
export function assetProgramName(department: DepartmentDefinition): string {
  return `${programPrefix(department)} ASSET`
}

/** The announcement program of one department, e.g. `IT Announcement`. */
export function announcementProgramName(department: DepartmentDefinition): string {
  return `${programPrefix(department)} Announcement`
}

export function assetModuleId(department: DepartmentId): AssetModuleId {
  return `asset-${department}`
}

export function isAssetModule(module: ModuleId): module is AssetModuleId {
  return module.startsWith('asset-')
}

/** The department an `asset-*` id belongs to. */
export function departmentOfAssetModule(module: AssetModuleId): DepartmentId {
  return module.slice('asset-'.length) as DepartmentId
}

export function announcementModuleId(department: DepartmentId): AnnouncementModuleId {
  return `announcement-${department}`
}

export function isAnnouncementModule(module: ModuleId): module is AnnouncementModuleId {
  return module.startsWith('announcement-')
}

/** The department an `announcement-*` id belongs to. */
export function departmentOfAnnouncementModule(module: AnnouncementModuleId): DepartmentId {
  return module.slice('announcement-'.length) as DepartmentId
}

/** One stores program per department, generated so a new department gets one. */
const ASSET_MODULES: readonly ModuleDefinition[] = DEPARTMENTS.filter(department => department.ownsStock !== false).map((department) => ({
  id: assetModuleId(department.id),
  department: department.id,
  name: assetProgramName(department),
  summary:
    `What the ${department.name} store holds, what has been asked for, and the monthly count. ` +
    'Other departments see what it shares and can ask for it.',
  status: 'ready',
  audience: 'internal',
  pinned: true
}))

/**
 * One announcement program per department, generated beside the stores program
 * and for the same reason. The department's team opens this page; announcements
 * addressed to other teams still reach those teams through their home feed.
 *
 * All five are one screen — `AnnouncementScreen` reads the department off the
 * route — and one table on the TCF ASSET server. What differs per department is
 * the name on the card and which announcements the page shows.
 */
const ANNOUNCEMENT_MODULES: readonly ModuleDefinition[] = DEPARTMENTS.map((department) => ({
  id: announcementModuleId(department.id),
  department: department.id,
  name: announcementProgramName(department),
  summary:
    `Announce something from ${department.name} and choose the departments it goes to. ` +
    'Assistant Senior and above.',
  status: 'ready',
  audience: 'internal',
  pinned: true
}))

export const MODULES: readonly ModuleDefinition[] = [
  ...ASSET_MODULES,
  {
    id: 'time-attendance',
    department: 'hr',
    name: 'Time Attendance',
    summary: 'Connect the fingerprint terminal, synchronize scan records, and explore and export attendance history.',
    status: 'ready',
    audience: 'internal'
  },
  {
    id: 'attendance-mail-sender',
    department: 'hr',
    name: 'Attendance Mail Sender',
    summary:
      'Email each employee their own attendance PDF, one message at a time, with every ' +
      'file checked against the list before anything is sent.',
    status: 'ready',
    audience: 'internal'
  },
  {
    id: 'document-mail-sender',
    department: 'hr',
    name: 'Document Mail Sender',
    summary:
      'Send each person on a list their own file from a folder, matched by the name in the ' +
      'file name. One message at a time, and nothing goes out where two people could fit.',
    status: 'ready',
    audience: 'internal',
    alsoIn: ['it']
  },
  {
    id: 'email-signature',
    department: 'it',
    name: 'Email Template & Signature Builder',
    summary:
      'Build the eM Client signature and template for one person from their department, and save ' +
      'the settings file they import.',
    status: 'ready',
    audience: 'internal'
  },
  {
    id: 'employee-directory',
    department: 'hr',
    name: 'Employee Directory',
    summary:
      'Synchronize the company directory, organize employees by company and team, and maintain reporting lines.',
    status: 'ready',
    audience: 'internal',
    alsoIn: ['it']
  },
  {
    id: 'it-issue-report',
    department: 'it',
    name: 'IT Issue Case Report',
    summary: 'Report a fault to IT and follow the case until it is closed.',
    status: 'ready',
    audience: 'service'
  },
  {
    id: 'configuration-reminders',
    department: 'it',
    name: 'Configuration Reminders',
    summary:
      'Track configuration expiry dates, alert everyone in IT on the reminder date, and place the work on the shared calendar.',
    status: 'ready',
    audience: 'internal'
  },
  {
    id: 'network-monitor', department: 'it', name: 'Network Monitor',
    summary: 'Monitor office devices, manage IP settings and follow connection incidents.',
    status: 'ready', audience: 'internal'
  },
  {
    id: 'new-employee-email',
    department: 'hr',
    name: 'Email for New Employee',
    summary:
      'Create company mailboxes for new employees from start to finish and issue each mailbox with its own one-time password.',
    status: 'ready',
    audience: 'internal'
  },
  {
    id: 'pc-setup', department: 'it', name: 'PC Setup',
    summary: 'ล้างข้อมูลพนักงานเดิมและเตรียมเครื่อง Windows สำหรับพนักงานใหม่',
    status: 'ready', audience: 'internal'
  },
  {
    id: 'new-employee-computers',
    department: 'it',
    name: 'New Employee Computers',
    summary: 'Set the computers currently at IT and handle requests from HR for new employees.',
    status: 'ready',
    audience: 'internal'
  },
  {
    id: 'reset-email-password',
    department: 'it',
    name: 'Reset email password',
    summary: 'Find the email provider and reset a mailbox password with a custom or randomly generated password.',
    status: 'ready',
    audience: 'internal'
  },
  {
    id: 'app-control',
    department: 'it',
    name: 'App control',
    summary: 'Organize department programs and assign public programs to each department.',
    status: 'ready',
    audience: 'internal'
  },
  ...ANNOUNCEMENT_MODULES
] as const

export function findDepartment(id: DepartmentId): DepartmentDefinition | undefined {
  return DEPARTMENTS.find((department) => department.id === id)
}

export function findModule(id: ModuleId): ModuleDefinition | undefined {
  return MODULES.find((module) => module.id === id)
}

/** Temporary workbench access requested for employee 5002 while the portal is being completed. */
export function hasTemporaryFullProgramAccess(employeeId: string | null | undefined): boolean {
  const normalized = (employeeId ?? '').toLocaleUpperCase().replace(/[^A-Z0-9]/g, '')
  return normalized === '5002' || normalized === 'TH5002'
}

/** Whether a signed-in employee may open one program from a global listing. */
export function canAccessModule(
  module: ModuleDefinition,
  viewerDepartment: DepartmentId | null,
  employeeId?: string | null,
  access?: { grants: Record<string, boolean>; administer: boolean }
): boolean {
  if (module.id === 'network-monitor' || module.id === 'pc-setup') return viewerDepartment === 'it'
  if (module.placement === 'profile') return true
  if (access?.administer) return true
  if (access && !hasTemporaryFullProgramAccess(employeeId)) {
    const permission = ({ 'time-attendance': 'readTerminalScans', 'attendance-mail-sender': 'attendanceMail', 'new-employee-email': 'provisionMail' } as Record<string, string>)[module.id]
    if (permission) return access.grants[permission] === true
    if (module.id === 'employee-directory' && (access.grants.manageDirectory || access.grants.manageStructure || access.grants.syncDirectory)) return true
  }
  if (module.id === 'app-control') return viewerDepartment === 'it'
  return hasTemporaryFullProgramAccess(employeeId) || module.audience === 'service' || Boolean(viewerDepartment && (
    module.department === viewerDepartment || module.alsoIn?.includes(viewerDepartment)
  ))
}

/**
 * The department a program is opened *from*, which is not always the one that
 * owns it.
 *
 * `standingOn` is the department page the operator is on, or null when there is
 * none — the daily home's program cards and its search results open a program
 * from nowhere in particular, and the owner is the right place to send them
 * back to.
 *
 * This exists because the route used to record `findModule(id).department`, the
 * owner, full stop. Three programs are listed on two departments' pages through
 * `alsoIn`, and opening Employee Directory or either sender from the **IT**
 * page recorded `hr`: the back button said "HR" and landed on the HR page, from
 * a tool the operator had opened in IT. Reproduced in the running application
 * before it was changed, and the cases below are that reproduction.
 *
 * It lives in `shared/` rather than beside the navigation store for the reason
 * `homeData.ts` gives at length: `tsconfig.node.json` covers `tests/` and does
 * not list `renderer`, so a test that reached into the renderer for this would
 * compile under Vitest and break `npm run build`.
 */
export function openedFromDepartment(module: ModuleId, standingOn: DepartmentId | null): DepartmentId {
  const owner = findModule(module)?.department
  if (standingOn === null) return owner ?? 'hr'
  // IT can now assign public programs beyond their original catalogue placement.
  return standingOn
}

export type ProgramOrigin = { kind: 'home' } | { kind: 'department'; department: DepartmentId }

/**
 * The doorway a program must return to. A Home shortcut is not a disguised
 * department link: Back from Frequently used returns Home.
 */
export function programOrigin(module: ModuleId, standingOn: DepartmentId | null): ProgramOrigin {
  return standingOn === null
    ? { kind: 'home' }
    : { kind: 'department', department: openedFromDepartment(module, standingOn) }
}

/** The tools on one department's page, in the order they were declared. */
export function modulesFor(department: DepartmentId): ModuleDefinition[] {
  return MODULES.filter((module) => module.placement !== 'profile' &&
    (module.department === department || module.alsoIn?.includes(department)))
}

export function internalModulesFor(department: DepartmentId): ModuleDefinition[] {
  return modulesFor(department).filter((module) => module.audience === 'internal')
}

export function serviceModulesFor(department: DepartmentId): ModuleDefinition[] {
  return modulesFor(department).filter((module) => module.audience === 'service')
}

export function visibleModulesFor(department: DepartmentId, isDepartmentMember: boolean): ModuleDefinition[] {
  return modulesFor(department).filter((module) => isDepartmentMember || module.audience === 'service')
}

/** The programs a department page sorts into categories: everything unpinned. */
export function categorizedModulesFor(department: DepartmentId): ModuleDefinition[] {
  return modulesFor(department).filter((module) => !module.pinned)
}

/** The programs pinned above the categories on a department page. */
export function pinnedModulesFor(department: DepartmentId): ModuleDefinition[] {
  return modulesFor(department).filter((module) => module.pinned)
}

/**
 * Whether a department has anything of its own behind it yet. Drives the home
 * screen, and so deliberately ignores the stores program: every department has
 * that one, and counting it would make every department look equally furnished.
 */
export function hasModules(department: DepartmentId): boolean {
  return modulesFor(department).some((module) => module.department === department && !module.pinned)
}
