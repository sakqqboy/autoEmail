import type { ItAsset, ItAssetAttributes, ItAssetDetail, ItAssetInput, ItAssetOptions } from './itAssets'
export const pcDepartments = ['Manager','Accounting','Legal','IT','Audit','HR'] as const
export type PcDepartment = typeof pcDepartments[number]
export const pcApplications = { chrome: 'Google Chrome', foxit: 'Foxit PDF Reader', emclient: 'eM Client' } as const
export type PcApplication = keyof typeof pcApplications
export interface PcRequest {
  action: 'clean' | 'setup'
  target: string
  department: PcDepartment
  username: string
  apps: PcApplication[]
  recordId: number
}
export interface PcInventory { machine:string; scannedAt:string; serialNo:string; attributes:Partial<ItAssetAttributes>; warnings:string[] }
export const pcReasons = { NEW_DEVICE:'New device', INVENTORY:'Inventory review', REASSIGNMENT:'Reassign to another employee', EMPLOYEE_LEFT:'Employee departure', PERFORMANCE:'Slow or unstable computer', MALWARE:'Malware or security incident', OS_REINSTALL:'Windows reinstall', HARDWARE_REPAIR:'Hardware repair', OTHER:'Other (explain below)' } as const
export interface PcAssetReview { inventory:PcInventory; options:ItAssetOptions; computers:ItAsset[]; candidates:{asset:ItAssetDetail;matchedBy:string[];strong:boolean}[] }
export interface PcAssetSave { assetId:number|null; asset:ItAssetInput; kind:'UPDATE'|'CLEANUP'|'REPAIR'|'TRANSFER'; reason:keyof typeof pcReasons; note:string; date:string; employeeId?:number; vendor:string; reference:string; operation:'clean'|'setup'|null }
export interface PcAssetSaved { asset:ItAssetDetail; recordId:number }
export interface PcState { machine: string; user: string; running: boolean; message: string; success: boolean; canRestart: boolean }
export const pcShares = {
  O: ['tcfserver','Accounting'], R: ['tcfserver','HR'], X: ['tcfserver','ExpressA'],
  P: ['tcf-nas','Control Sheet'], U: ['tcf-nas','Public'], V: ['tcf-nas','Scan ACT'],
  W: ['tcf-nas','Scan LEGAL'], Y: ['tcf-nas','Scan Personal'], Z: ['tcf-nas','Scan PUBLIC'],
  A: ['tcf-nas','Audit'], N: ['tcf-nas','ECPAY'], S: ['tcf-nas','IT']
} as const
const departmentPlan: Record<PcDepartment, { serverUser: string; letters: string }> = {
  Manager: { serverUser:'MD-01', letters:'ORXPUVWYZANS' },
  Accounting: { serverUser:'tcf\\act-01', letters:'OXPV' },
  Legal: { serverUser:'LEGAL-01', letters:'PUWZ' },
  IT: { serverUser:'MD-01', letters:'OS' },
  Audit: { serverUser:'tcf\\act-01', letters:'A' },
  HR: { serverUser:'HR-01', letters:'ORPYS' }
}
export function pcPlan(department: PcDepartment) {
  const plan = departmentPlan[department]
  return { serverUser: plan.serverUser, shares: [...plan.letters].map(letter => {
    const [host,folder] = pcShares[letter as keyof typeof pcShares]
    return { letter, host, folder }
  }) }
}
