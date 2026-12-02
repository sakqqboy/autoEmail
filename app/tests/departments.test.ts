import { describe, expect, it } from 'vitest'
import {
  DEPARTMENTS,
  MODULES,
  announcementModuleId,
  announcementProgramName,
  assetModuleId,
  assetProgramName,
  canAccessModule,
  categorizedModulesFor,
  departmentOfAnnouncementModule,
  departmentOfAssetModule,
  findDepartment,
  findModule,
  hasTemporaryFullProgramAccess,
  hasModules,
  internalModulesFor,
  isAnnouncementModule,
  isAssetModule,
  modulesFor,
  openedFromDepartment,
  programOrigin,
  pinnedModulesFor,
  serviceModulesFor,
  visibleModulesFor,
  type DepartmentId
} from '../src/shared/departments'

/**
 * The catalogue behind TCF Connect's home screen.
 *
 * These are cheap checks on a hand-written list, and they earn their keep for
 * one reason: the home screen is rendered from `DEPARTMENTS`, the department
 * pages from `MODULES`, and the badges from a map keyed by `DepartmentId`. A
 * typo in an id shows up here as a failing test in a second, rather than as a
 * department that opens onto nothing.
 */

describe('departments', () => {
  it('lists the six departments the shell opens onto', () => {
    expect(DEPARTMENTS.map((d) => d.id)).toEqual(['accounting', 'audit', 'hr', 'it', 'legal', 'ma'])
  })

  it('gives every department a name, a full name and a tagline', () => {
    for (const department of DEPARTMENTS) {
      expect(department.name.trim()).not.toBe('')
      expect(department.fullName.trim()).not.toBe('')
      expect(department.tagline.trim()).not.toBe('')
    }
  })

  // The zoom on the way into a department shows the full name, so an
  // abbreviation left un-expanded there is a blank-looking headline rather than
  // a crash. These are the three that stand for something.
  it('spells out the abbreviated names', () => {
    expect(findDepartment('hr')?.fullName).toBe('Human Resource Management')
    expect(findDepartment('it')?.fullName).toBe('Information Technology')
    expect(findDepartment('ma')?.fullName).toBe('Mergers & Acquisitions')
  })

  it('has no duplicate ids', () => {
    const ids = DEPARTMENTS.map((d) => d.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('finds one by id, and nothing by a name that is not one', () => {
    expect(findDepartment('hr')?.name).toBe('HR')
    expect(findDepartment('nowhere' as DepartmentId)).toBeUndefined()
  })
})

describe('modules', () => {
  it('belongs to a department that exists', () => {
    const known = new Set(DEPARTMENTS.map((d) => d.id))
    for (const module of MODULES) {
      expect(known.has(module.department)).toBe(true)
    }
  })

  it('has no duplicate ids', () => {
    const ids = MODULES.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('gives HR its tools in the order they were asked for', () => {
    expect(categorizedModulesFor('hr').map((m) => m.id)).toEqual([
      'time-attendance',
      'attendance-mail-sender',
      'document-mail-sender',
      'employee-directory',
      'new-employee-email'
    ])
  })

  it('marks the implemented HR and IT programs ready', () => {
    for (const id of [
      'time-attendance',
      'employee-directory',
      'attendance-mail-sender',
      'document-mail-sender',
      'email-signature',
      'new-employee-email'
    ] as const) {
      expect(findModule(id)?.status).toBe('ready')
    }
    expect(findModule('it-issue-report')?.status).toBe('ready')
  })

  it('does not leave implemented programs hidden behind planned catalogue defaults', () => {
    const planned = MODULES.filter((module) => module.status === 'planned').map((module) => module.id)
    expect(planned).toEqual([])
  })

  it('reports which departments have something of their own behind them', () => {
    expect(hasModules('hr')).toBe(true)
    expect(hasModules('it')).toBe(true)
    expect(DEPARTMENTS.filter((d) => hasModules(d.id)).map((d) => d.id)).toEqual(['hr', 'it'])
  })

  /**
   * The catalogue the customer set out on 22 Sep 2026, department by
   * department. It is written out here in full because it is the one thing in
   * this file that is a decision rather than a derivation — every other test
   * checks the shape of the list, and this one checks it is the right list.
   *
   * Note what IT is *not*. Until this catalogue arrived, every program carried
   * `alsoIn: ['it']` and a test here demanded it, on the rule that IT lists
   * every program in the building. IT's list grows only when the customer adds
   * a specific IT-owned program
   * and three it opens to requests: it has its own announcement, so HR's is not
   * on its page, and no other department's stores program is either.
   */
  it('gives each department the programs it was asked for, in both buckets', () => {
    const internal = (department: DepartmentId): string[] =>
      internalModulesFor(department).map((module) => module.id)
    const service = (department: DepartmentId): string[] =>
      serviceModulesFor(department).map((module) => module.id)

    expect(internal('it')).toEqual([
      'asset-it',
      'document-mail-sender',
      'email-signature',
      'employee-directory',
      'configuration-reminders',
      'network-monitor',
      'pc-setup',
      'new-employee-computers',
      'reset-email-password',
      'app-control',
      'announcement-it'
    ])
    expect(service('it')).toEqual(['it-issue-report'])

    expect(internal('hr')).toEqual([
      'asset-hr',
      'time-attendance',
      'attendance-mail-sender',
      'document-mail-sender',
      'employee-directory',
      'new-employee-email',
      'announcement-hr'
    ])
    expect(service('hr')).toEqual([])

    // Everybody else has the two generated programs and nothing more, until
    // they ask for something.
    for (const department of ['accounting', 'legal', 'ma'] as const) {
      expect(internal(department)).toEqual([assetModuleId(department), announcementModuleId(department)])
      expect(service(department)).toEqual([])
    }
  })

  it('does not bundle the separate ByPass vault in TCF Connect', () => {
    expect(MODULES.some(module => String(module.id) === 'password-helper')).toBe(false)
  })

  it('keeps Attendance Mail Sender exclusively in HR', () => {
    expect(internalModulesFor('hr').map((module) => module.id)).toContain('attendance-mail-sender')
    expect(internalModulesFor('it').map((module) => module.id)).not.toContain('attendance-mail-sender')
    expect(findModule('attendance-mail-sender')?.department).toBe('hr')
  })

  it('keeps Email for New Employee exclusively in HR', () => {
    const module = findModule('new-employee-email')!
    expect(module.department).toBe('hr')
    expect(module.audience).toBe('internal')
    expect(canAccessModule(module, 'hr')).toBe(true)
    for (const department of DEPARTMENTS.filter((candidate) => candidate.id !== 'hr')) {
      expect(canAccessModule(module, department.id)).toBe(false)
      expect(visibleModulesFor(department.id, false).map((candidate) => candidate.id)).not.toContain(module.id)
    }
  })

  it('temporarily gives employee 5002 program access without IT management rights', () => {
    expect(hasTemporaryFullProgramAccess('5002')).toBe(true)
    expect(hasTemporaryFullProgramAccess('TH5002')).toBe(true)
    expect(hasTemporaryFullProgramAccess('TH-5002')).toBe(true)
    expect(hasTemporaryFullProgramAccess('TH5003')).toBe(false)
    for (const module of MODULES) {
      expect(canAccessModule(module, null, 'TH5002')).toBe(!['app-control','network-monitor','pc-setup'].includes(module.id))
    }
  })

  it('never lists a second department that does not exist, or its own', () => {
    const known = new Set(DEPARTMENTS.map((d) => d.id))
    for (const module of MODULES) {
      for (const also of module.alsoIn ?? []) {
        expect(known.has(also)).toBe(true)
        expect(also).not.toBe(module.department)
      }
    }
  })

  it('returns an empty list for a department with no tools of its own', () => {
    expect(categorizedModulesFor('accounting').map((module) => module.id)).toEqual([])
  })

  it('shows internal programs only to members of their owning department', () => {
    expect(visibleModulesFor('hr', false).map((module) => module.id)).toEqual([])
    expect(visibleModulesFor('hr', true).map((module) => module.id)).toEqual(modulesFor('hr').map((module) => module.id))
    // The signature builder moved from service to internal with the 22 Sep
    // catalogue: it is IT's own tool, not IT's front door.
    expect(findModule('email-signature')?.audience).toBe('internal')
    expect(visibleModulesFor('it', false).map((module) => module.id)).not.toContain('email-signature')
  })

  it('places each department ASSET and Announcement among its internal programs', () => {
    for (const department of DEPARTMENTS) {
      for (const id of [...(department.ownsStock === false ? [] : [assetModuleId(department.id)]), announcementModuleId(department.id)]) {
        expect(internalModulesFor(department.id).some((module) => module.id === id)).toBe(true)
        expect(canAccessModule(findModule(id)!, department.id)).toBe(true)
        expect(canAccessModule(findModule(id)!, null)).toBe(false)
      }
    }
  })
})

/**
 * Where a program's back button goes.
 *
 * This is the regression test for a bug the customer found: three programs are
 * listed on two departments' pages, and all three sent the operator back to the
 * department that *owns* them rather than the one they had opened it from.
 */
describe('opening a program from a department page', () => {
  it('returns a program opened from Home to Home', () => {
    expect(programOrigin('new-employee-email', null)).toEqual({ kind: 'home' })
  })

  it('returns a program opened from a department to that department', () => {
    expect(programOrigin('employee-directory', 'it')).toEqual({ kind: 'department', department: 'it' })
  })
  it('comes back to the page it was opened from, not to whoever owns it', () => {
    // The two shared programs, opened from IT. Each is owned by HR.
    for (const id of ['employee-directory', 'document-mail-sender'] as const) {
      expect(findModule(id)?.department).toBe('hr')
      expect(openedFromDepartment(id, 'it')).toBe('it')
      expect(openedFromDepartment(id, 'hr')).toBe('hr')
    }
  })

  it('falls back to the owner when the operator is standing nowhere', () => {
    // The daily home opens a program with no department page behind it.
    expect(openedFromDepartment('employee-directory', null)).toBe('hr')
    expect(openedFromDepartment('email-signature', null)).toBe('it')
  })

  it('returns assigned public programs to the receiving department page', () => {
    expect(openedFromDepartment('email-signature', 'legal')).toBe('legal')
    expect(openedFromDepartment('announcement-hr', 'ma')).toBe('ma')
  })

  it('sends every program on a department page back to that page', () => {
    for (const department of DEPARTMENTS) {
      for (const module of modulesFor(department.id)) {
        expect(openedFromDepartment(module.id, department.id)).toBe(department.id)
      }
    }
  })
})

/**
 * The two programs every department has, and the only two generated rather than
 * written out: the stores program and the announcement program. These check the
 * generation, because a department added to `DEPARTMENTS` without them would
 * reach its page as a missing picture and a card that opens nothing.
 */
describe('the programs every department has', () => {
  it('pins announcements for every department and ASSET only for stock owners', () => {
    for (const department of DEPARTMENTS) {
      expect(pinnedModulesFor(department.id).map((module) => module.id)).toEqual([
        ...(department.ownsStock === false ? [] : [assetModuleId(department.id)]),
        announcementModuleId(department.id)
      ])
    }
    expect(MODULES.filter((module) => module.pinned).length).toBe(DEPARTMENTS.length + DEPARTMENTS.filter(d => d.ownsStock !== false).length)
  })

  it('makes each implemented department Asset and Announcement available', () => {
    for (const department of DEPARTMENTS) {
      expect(findModule(assetModuleId(department.id))?.status).toBe(department.ownsStock === false ? undefined : 'ready')
      expect(findModule(announcementModuleId(department.id))?.status).toBe('ready')
    }
  })

  it('lists each department Asset and Announcement for its team', () => {
    for (const department of DEPARTMENTS) {
      expect(findModule(assetModuleId(department.id))?.audience).toBe(department.ownsStock === false ? undefined : 'internal')
      expect(findModule(announcementModuleId(department.id))?.audience).toBe('internal')
    }
  })

  it('is the first thing on every department page', () => {
    for (const department of DEPARTMENTS) {
      expect(modulesFor(department.id)[0]?.id).toBe(department.ownsStock === false ? announcementModuleId(department.id) : assetModuleId(department.id))
    }
  })

  it('names itself after its department, with M&A as the home screen writes it', () => {
    expect(DEPARTMENTS.map((d) => assetProgramName(d))).toEqual([
      'Accounting ASSET',
      'Audit ASSET',
      'HR ASSET',
      'IT ASSET',
      'Legal ASSET',
      'M&A ASSET'
    ])
    expect(DEPARTMENTS.map((d) => announcementProgramName(d))).toEqual([
      'Accounting Announcement',
      'Audit Announcement',
      'HR Announcement',
      'IT Announcement',
      'Legal Announcement',
      'M&A Announcement'
    ])
    expect(findModule('asset-it')?.name).toBe('IT ASSET')
    expect(findModule('announcement-it')?.name).toBe('IT Announcement')
  })

  it('is recognised by shape, and names the department it belongs to', () => {
    for (const department of DEPARTMENTS) {
      const asset = assetModuleId(department.id)
      expect(isAssetModule(asset)).toBe(true)
      expect(departmentOfAssetModule(asset)).toBe(department.id)

      const announcement = announcementModuleId(department.id)
      expect(isAnnouncementModule(announcement)).toBe(true)
      expect(departmentOfAnnouncementModule(announcement)).toBe(department.id)
    }
    expect(isAssetModule('attendance-mail-sender')).toBe(false)
    expect(isAnnouncementModule('attendance-mail-sender')).toBe(false)
    // Neither test may answer for the other's ids.
    expect(isAssetModule('announcement-hr')).toBe(false)
    expect(isAnnouncementModule('asset-hr')).toBe(false)
  })

  it('is left out of the categories the operator arranges', () => {
    for (const department of DEPARTMENTS) {
      const categorized = categorizedModulesFor(department.id).map((module) => module.id)
      expect(categorized.some((id) => isAssetModule(id) || isAnnouncementModule(id))).toBe(false)
    }
  })
})
