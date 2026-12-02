import { describe, expect, it } from 'vitest'
import { organizationAttendanceScope, type OrganizationAccess } from '../../src/modules/workspace/organization-access.ts'
import type { WorkspaceEmployee, WorkspaceUnit } from '../../src/modules/workspace/workspace.repository.ts'
const employee = (id: string, unit: string, sourceRole: string, managerId: string | null = null) => ({ externalId: id, organizationUnitId: unit, externalRole: sourceRole, managerId, externalEntityId: 'company', externalTeamId: unit, externalPosition: id === 'member' ? 'Chief Executive' : 'Junior' }) as WorkspaceEmployee
const people = [employee('own','division','Approver'),employee('member','pod','Member','own'),employee('peer','pod','Approver'),employee('outside','other','Member')]
const units = [{ id:'division',parentId:null,type:'REGION',kind:'UNIT' },{id:'pod',parentId:'division',type:'POD',kind:'TEAM'},{id:'other',parentId:null,type:'REGION',kind:'UNIT'}] as WorkspaceUnit[]
const access = (scope: OrganizationAccess['scopes'][number]['scope'], lowerRankOnly = false): OrganizationAccess => ({ grants:{},scopes:[{scope,lowerRankOnly}],sourceRanks:{Member:1,Approver:2} })
describe('organization attendance visibility',()=>{
  it('does not derive permissions from a senior job title',()=>expect(organizationAttendanceScope(access('SELF'),people,people[0],units).map(row=>row.externalId)).toEqual(['own']))
  it('supports arbitrary unit types and a configured subtree',()=>expect(organizationAttendanceScope(access('SUBTREE'),people,people[0],units).map(row=>row.externalId)).toEqual(['own','member','peer']))
  it('uses reporting relationships independently of department labels',()=>expect(organizationAttendanceScope(access('REPORTS'),people,people[0],units).map(row=>row.externalId)).toEqual(['own','member']))
  it('uses source role levels, not job titles, for an explicitly limited team profile',()=>{
    const teamPeople=[{...people[0]!,organizationUnitId:'pod',externalTeamId:'pod'},...people.slice(1)]
    expect(organizationAttendanceScope(access('TEAM',true),teamPeople,teamPeople[0],units).map(row=>row.externalId)).toEqual(['own','member'])
  })
})
