import { describe, expect, it } from 'vitest'
import { planImportedUnitReconciliation } from '../../src/modules/workspace/organization-import.ts'

const unit = (id: string, kind: string, parentId: string | null, legalEntityId: string | null = null, managedLocally = false) =>
  ({ id, kind, parentId, legalEntityId, managedLocally, active: true })

describe('authoritative organization import reconciliation', () => {
  it('uses an exact entity ID for an alias while preserving manual employee intent and historical rows', () => {
    const units = [unit('root', 'ROOT', null), unit('entity-a', 'ENTITY', 'root', 'entity-a'),
      unit('seed-a', 'ENTITY', 'root', 'entity-a'), unit('seed-team', 'TEAM', 'seed-a'),
      unit('unrelated-company', 'ENTITY', 'root', 'entity_a')]
    const result = planImportedUnitReconciliation(units, new Set(['root', 'entity-a']),
      [{ unitId: 'seed-a', active: true, manual: true }, { unitId: 'unrelated-company', active: true, manual: false }], new Set())
    expect(result.aliases).toEqual([{ from: 'seed-a', to: 'entity-a' }])
    expect(result.archiveIds).toEqual(['seed-a', 'seed-team'])
  })
  it('protects local nodes, scoped access, manual assignments and all their ancestors', () => {
    const units = [unit('root', 'ROOT', null), unit('entity-a', 'ENTITY', 'root', 'entity-a'),
      unit('local-company', 'ENTITY', 'root', 'entity-a', true), unit('bound-company', 'ENTITY', 'root', 'entity-a'),
      unit('parent', 'UNIT', 'root'), unit('local-team', 'TEAM', 'parent', null, true),
      unit('manual-parent', 'UNIT', 'root'), unit('manual-team', 'TEAM', 'manual-parent'), unit('unused', 'TEAM', 'root')]
    const result = planImportedUnitReconciliation(units, new Set(['root', 'entity-a']),
      [{ unitId: 'manual-team', active: false, manual: true }], new Set(['bound-company']))
    expect(result.aliases).toEqual([])
    expect(result.archiveIds).toEqual(['unused'])
  })
})
