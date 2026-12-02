import { expect,it } from 'vitest'
import { normalizePcInventory, proposedPcAttributes } from '../src/shared/pcInventory'
it('refuses firmware placeholders as identity and keeps missing values explicit',()=>{
  const data=normalizePcInventory({machine:'TEST',scannedAt:'2026-11-11T00:00:00Z',serialNo:'To be filled by O.E.M.',attributes:{hardwareUuid:'00000000-0000-0000-0000-000000000000',cpu:' Test CPU '},warnings:[]})
  expect(data.serialNo).toBe('');expect(data.attributes.hardwareUuid).toBe('')
  expect(data.attributes.cpu).toBe('Test CPU');expect(data.attributes.ram).toBe('')
  expect(data.warnings).toContain('Windows did not provide a reliable serial number or hardware UUID. Confirm the physical asset manually.')
})
it('bounds long device descriptions and explains truncation rather than failing the complete read',()=>{
  const data=normalizePcInventory({machine:'TEST',scannedAt:'2026-11-11T00:00:00Z',serialNo:'REAL-SERIAL',attributes:{storage:'a'.repeat(200)},warnings:['One unavailable class']})
  expect(data.attributes.storage).toHaveLength(160);expect(data.warnings).toHaveLength(2)
})
it('updates only detected hardware and preserves condition, purchase facts and unavailable specifications',()=>{
  const proposed=proposedPcAttributes({machine:'TEST',scannedAt:'2026-11-11T00:00:00Z',serialNo:'REAL-SERIAL',attributes:{ram:'32 GB',cpu:'',condition:'GOOD',supplier:'Wrong default',location:'Wrong default'},warnings:[]},
    {condition:'DAMAGED',purchaseCost:24000,supplier:'Actual supplier',location:'Floor 2',cpu:'Existing CPU',ram:'16 GB',notes:'Keep this'})
  expect(proposed).toMatchObject({condition:'DAMAGED',purchaseCost:24000,supplier:'Actual supplier',location:'Floor 2',cpu:'Existing CPU',ram:'32 GB',notes:'Keep this'})
})
