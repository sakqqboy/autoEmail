interface ImportedUnit {
  id: string
  parentId: string | null
  legalEntityId: string | null
  kind: string
  active: boolean
  managedLocally: boolean
}

/** Reconcile initial seed units after an authoritative directory import.
 * Entity aliases require the exact upstream entity ID; names never identify a
 * company. Local units, scoped grants and referenced ancestors stay intact. */
export function planImportedUnitReconciliation(
  units: ImportedUnit[],
  sourceUnitIds: Set<string>,
  references: { unitId: string; active: boolean; manual: boolean }[],
  boundUnitIds: Set<string>
): { aliases: { from: string; to: string }[]; archiveIds: string[] } {
  const sourceEntities = new Map(
    units.filter(unit => unit.active && sourceUnitIds.has(unit.id) && unit.kind === 'ENTITY' && unit.legalEntityId === unit.id)
      .map(unit => [unit.id, unit])
  )
  const aliases = units.filter(unit => unit.active && unit.kind === 'ENTITY' &&
    !sourceUnitIds.has(unit.id) && !unit.managedLocally && !boundUnitIds.has(unit.id) &&
    unit.legalEntityId !== null && sourceEntities.has(unit.legalEntityId))
    .map(unit => ({ from: unit.id, to: unit.legalEntityId! }))
  const aliasTargets = new Map(aliases.map(alias => [alias.from, alias.to]))
  const referenced = new Set(references.filter(reference => reference.active || reference.manual)
    .map(reference => aliasTargets.get(reference.unitId) ?? reference.unitId))
  const archive = new Set(units.filter(unit => unit.active && unit.kind !== 'ROOT' &&
    !sourceUnitIds.has(unit.id) && !unit.managedLocally && !boundUnitIds.has(unit.id) && !referenced.has(unit.id))
    .map(unit => unit.id))
  // A protected child also protects every ancestor, including empty seed units.
  let changed = true
  while (changed) {
    changed = false
    for (const unit of units) {
      if (unit.active && !archive.has(unit.id) && unit.parentId && archive.delete(unit.parentId)) changed = true
    }
  }
  return { aliases, archiveIds: [...archive] }
}
