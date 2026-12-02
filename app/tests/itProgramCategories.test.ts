import { describe, expect, it } from 'vitest'
import { MODULES, modulesFor } from '../src/shared/departments'
import { groupItPrograms } from '../src/shared/itProgramCategories'

describe('IT program discovery', () => {
  const programs = modulesFor('it')
  it('can place every catalogue program once when IT explicitly assigns it', () => {
    const ids=groupItPrograms(MODULES).flatMap(group=>group.modules.map(module=>module.id))
    expect(ids.sort()).toEqual(MODULES.map(module=>module.id).sort())
    expect(ids.filter(id=>id==='new-employee-email')).toHaveLength(1)
  })
  it('keeps every IT entrance exactly once and does not add HR mailbox creation', () => {
    const grouped = groupItPrograms(programs).flatMap(category => category.modules.map(program => program.id))
    expect(grouped).toHaveLength(new Set(grouped).size)
    expect([...grouped].sort()).toEqual(programs.map(program => program.id).sort())
    expect(grouped).not.toContain('new-employee-email')
  })
  it('never adds a program missing from the permission-filtered input', () => {
    const allowed = programs.filter(program => program.id === 'it-issue-report')
    expect(groupItPrograms(allowed).map(category => category.id)).toEqual(['support'])
    expect(groupItPrograms(allowed, 'password')).toEqual([])
    expect(groupItPrograms([])).toEqual([])
  })
  it.each([
    ['รหัสผ่าน', ['reset-email-password']],
    ['เครื่องพิมพ์', ['network-monitor']],
    ['  RESET PASSWORD  ', ['reset-email-password']],
    ['ลายเซ็น', ['email-signature']],
    ['xyz-no-match', []]
  ])('finds the intended task for %s', (query, ids) => {
    expect(groupItPrograms(programs, query).flatMap(category => category.modules.map(program => program.id))).toEqual(ids)
  })
})
