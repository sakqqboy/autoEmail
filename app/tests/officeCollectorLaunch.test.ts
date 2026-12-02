import { describe, expect, it, vi } from 'vitest'
const spawn=vi.fn()
vi.mock('node:child_process',()=>({spawn}))
import { requireOfficeCollector } from '../src/main/office-collector'
describe('viewer startup',()=>{
 it('opens without a local collector, scanner, API or network connection',async()=>{
  expect(await requireOfficeCollector()).toBe(true)
  expect(spawn).not.toHaveBeenCalled()
 })
})
