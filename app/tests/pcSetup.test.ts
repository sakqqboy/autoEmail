import { describe, expect, it } from 'vitest'
import { pcDepartments, pcPlan } from '../src/shared/pcSetup'
describe('PC Setup department mappings',()=>{
  it.each(pcDepartments)('%s uses unique drive letters',department=>{
    const shares=pcPlan(department).shares
    expect(new Set(shares.map(s=>s.letter)).size).toBe(shares.length)
  })
  it.each(['Manager','HR'] as const)('%s uses Y for Scan Personal and P for Control Sheet',department=>{
    expect(pcPlan(department).shares).toEqual(expect.arrayContaining([
      {letter:'P',host:'tcf-nas',folder:'Control Sheet'},{letter:'Y',host:'tcf-nas',folder:'Scan Personal'}
    ]))
  })
})
