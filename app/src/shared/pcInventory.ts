import type { PcInventory } from './pcSetup'
import { EMPTY_IT_ATTRIBUTES, type ItAssetAttributes } from './itAssets'
export const PC_INVENTORY_ATTRIBUTES=['brand','model','cpu','ram','storage','os','hostname','ipAddress','macAddress','hardwareUuid'] as const
export function proposedPcAttributes(inventory:PcInventory,previous:Partial<ItAssetAttributes>={}):ItAssetAttributes {
  const detected=Object.fromEntries(PC_INVENTORY_ATTRIBUTES.map(key=>[key,inventory.attributes[key]]).filter(([,value])=>typeof value==='string'&&value.trim()))
  return {...EMPTY_IT_ATTRIBUTES,...previous,...detected}
}
export function normalizePcInventory(input:PcInventory):PcInventory {
  const result:PcInventory={machine:input.machine,scannedAt:input.scannedAt,serialNo:input.serialNo?.trim()??'',attributes:{},warnings:[...(input.warnings??[])]}
  const invalid=/^(?:to be filled by o\.?e\.?m\.?|default string|system serial number|unknown|none|not specified|n\/a|0+|f+)$/i
  if(invalid.test(result.serialNo))result.serialNo=''
  result.serialNo=result.serialNo.slice(0,100)
  for(const key of PC_INVENTORY_ATTRIBUTES){
    let value=String(input.attributes?.[key]??'').trim()
    if(invalid.test(value)||key==='hardwareUuid'&&/^(?:0|-|f)+$/i.test(value))value=''
    if(key==='hardwareUuid'&&value&&!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value))value=''
    if(value.length>160)result.warnings.push(`${key} exceeds the asset field limit; review its shortened value.`)
    result.attributes[key]=value.slice(0,160)
  }
  if(!result.serialNo&&!result.attributes.hardwareUuid)result.warnings.push('Windows did not provide a reliable serial number or hardware UUID. Confirm the physical asset manually.')
  return result
}
