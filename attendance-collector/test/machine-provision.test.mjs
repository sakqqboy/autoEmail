import test from 'node:test'
import assert from 'node:assert/strict'
import {provisionReaders,machineState} from '../src/machine-provision.mjs'
test('legacy provisioning cannot request or write SSH material',async()=>{let calls=0;await assert.rejects(provisionReaders({central:{stored(){calls++}},secrets:{setMany(){calls++}}}),/prohibited/);assert.equal(calls,0)})
test('machine state contains persisted counters and errors without employee records or credentials',()=>{
 const state=machineState({version:'1.8.13',hostname:'TCF-ITSERVER',interfaces:{eth:[{family:'IPv4',internal:false,address:'192.168.1.40'}]},
  office:{employees:{total:204,receivedAt:'2026-11-27T00:00:00Z'},history:{cursor:'44000'},scanner:{lastReadAt:'2026-11-27T00:00:01Z'}},
  attendance:{pending:7,uploadError:'offline'},network:{pending:2},archive:{tcf:44000,iapf:0},configuration:{}})
 assert.equal(state.employees.total,204);assert.equal(state.attendance.pending,7);assert.equal(state.attendance.error,'offline')
 assert.deepEqual(state.addresses,['192.168.1.40']);assert.equal(state.archive.tcf,44000)
 assert.equal(JSON.stringify(state).includes('privateKey'),false)
})
