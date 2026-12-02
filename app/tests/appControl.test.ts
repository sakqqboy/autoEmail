import { describe, expect, it } from 'vitest'
import { canOperateProgram, departmentPrograms, isProgramEnabled, isProgramVisible, type AppControlState } from '../src/shared/appControl'
import { MODULES, findModule } from '../src/shared/departments'

describe('program availability', () => {
  it('lists every assigned public program on the receiving department page without granting others', () => {
    const controls: AppControlState = {enabled:[],disabled:[],canManage:false,department:'audit',
      access:{'new-employee-email':'manage','document-mail-sender':'view'},catalog:[
        {moduleId:'new-employee-email',scope:'public',ownerDepartment:'hr',revision:2},
        {moduleId:'document-mail-sender',scope:'public',ownerDepartment:'hr',revision:1},
        {moduleId:'network-monitor',scope:'department',ownerDepartment:'it',revision:1}]}
    expect(departmentPrograms('audit',controls).map(module=>module.id)).toEqual(['document-mail-sender','new-employee-email'])
    expect(departmentPrograms('it',controls)).toEqual([])
    controls.access={}
    expect(departmentPrograms('audit',controls)).toEqual([])
  })
  it('hides inactive programs and reserves the management entrance for IT', () => {
    for (const module of MODULES.filter((entry) => entry.id !== 'app-control')) {
      expect(isProgramVisible(module, { enabled: [], disabled: [module.id], canManage: true })).toBe(false)
      expect(isProgramVisible(module, { enabled: [module.id], disabled: [], canManage: false })).toBe(false)
      expect(isProgramVisible(module, { enabled: [module.id], disabled: [], canManage: false, access: { [module.id]: 'view' } })).toBe(true)
      expect(canOperateProgram(module.id, { enabled: [], disabled: [], canManage: false, access: { [module.id]: 'view' } })).toBe(false)
      expect(canOperateProgram(module.id, { enabled: [], disabled: [], canManage: false, access: { [module.id]: 'manage' } })).toBe(true)
    }
    expect(isProgramVisible(findModule('app-control')!, { enabled: [], disabled: [], canManage: false })).toBe(false)
    expect(isProgramVisible(findModule('app-control')!, { enabled: [], disabled: [], canManage: true })).toBe(true)
  })
  it('keeps initial availability until IT makes a choice', () => {
    for (const module of MODULES) {
      expect(isProgramEnabled(module, { disabled: [], enabled: [] })).toBe(module.status === 'ready')
    }
  })

  it('opens implemented sender and shared Asset screens by default while preserving an explicit IT disable', () => {
    for(const id of ['document-mail-sender','asset-accounting','asset-hr','asset-legal','asset-ma'] as const) {
      const module=findModule(id)!
      expect(isProgramEnabled(module,{enabled:[],disabled:[]})).toBe(true)
      expect(isProgramEnabled(module,{enabled:[id],disabled:[id]})).toBe(false)
      expect(isProgramVisible(module,{enabled:[],disabled:[id],canManage:true})).toBe(false)
    }
  })

  it('lets IT enable initially inactive programs and disable them again', () => {
    for (const module of MODULES.filter((entry) => entry.id !== 'app-control')) {
      expect(isProgramEnabled(module, { disabled: [], enabled: [module.id] })).toBe(true)
      expect(isProgramEnabled(module, { disabled: [module.id], enabled: [] })).toBe(false)
    }
  })

  it('keeps the management entrance available to recover disabled programs', () => {
    expect(isProgramEnabled(findModule('app-control')!, { disabled: ['app-control'], enabled: [] })).toBe(true)
  })
})
