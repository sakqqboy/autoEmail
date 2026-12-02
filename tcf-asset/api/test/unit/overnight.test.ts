import {expect,it} from 'vitest'
import {classifyTcfDays,optionKey,type AttendanceOptions} from '../../src/modules/workforce/overnight.ts'
const stamp=(day:string,time:string)=>Date.parse(day+'T'+time+'+07:00')
const options=():AttendanceOptions=>({overnight:new Map(),reviews:new Map()})
const day='2026-11-16',next='2026-11-17',employee='fixture'
it('assigns a flagged 05:00 checkout to the previous workday, counting eleven hours from 18:00',()=>{
 const config=options();config.overnight.set(optionKey(employee,day),{enabled:true,revision:1})
 const result=classifyTcfDays(employee,[stamp(day,'08:30:00'),stamp(next,'05:00:00')],config)
 expect(result.get(day)).toMatchObject({clockOut:stamp(next,'05:00:00'),overtimeSeconds:39600,pending:false,overnight:true})
 expect(result.get(next)).toMatchObject({clockIn:null,clockOut:null,overtimeSeconds:0,pending:false})
})
it.each([{earlier:[]},{earlier:[stamp(day,'08:30:00')]}])('keeps an ambiguous early scan pending without inventing an arrival or OT ($earlier)',({earlier})=>{
 const result=classifyTcfDays(employee,[...earlier,stamp(next,'05:00:00')],options())
 expect(result.get(next)).toMatchObject({clockIn:null,clockOut:null,pending:true,overtimeSeconds:0})
 if(earlier.length)expect(result.get(day)).toMatchObject({clockOut:null,pending:true,overtimeSeconds:0})
})
it('treats an early scan as a new arrival when the previous day has a known checkout',()=>{
 const result=classifyTcfDays(employee,[stamp(day,'17:30:00'),stamp(next,'05:00:00')],options())
 expect(result.get(next)).toMatchObject({clockIn:stamp(next,'05:00:00'),pending:false})
 expect(result.get(day)?.overtimeSeconds).toBe(0)
})
it('applies explicit per-scan choices before the overnight flag and keeps other ambiguous scans pending',()=>{
 const config=options(),at=stamp(next,'05:00:00'),later=stamp(next,'05:01:00')
 config.overnight.set(optionKey(employee,day),{enabled:true,revision:1})
 config.reviews.set(optionKey(employee,new Date(at).toISOString()),{decision:'clock_in',revision:1})
 expect(classifyTcfDays(employee,[at],config).get(next)?.clockIn).toBe(at)
 config.overnight.clear();config.reviews.set(optionKey(employee,new Date(at).toISOString()),{decision:'previous_day_out',revision:2})
 const reviewed=classifyTcfDays(employee,[later,at],config)
 expect(reviewed.get(day)?.clockOut).toBe(at)
 expect(reviewed.get(next)?.earlyScans.map(scan=>scan.classification)).toEqual(['previous_day_out','pending_review'])
 config.reviews.set(optionKey(employee,new Date(at).toISOString()),{decision:'auto',revision:3})
 expect(classifyTcfDays(employee,[at],config).get(next)?.pending).toBe(true)
})
it('stops overnight assignment at exactly 06:00 and deduplicates unordered scans',()=>{
 const config=options();config.overnight.set(optionKey(employee,day),{enabled:true,revision:1})
 const before=stamp(next,'05:59:59'),after=stamp(next,'06:00:00')
 const result=classifyTcfDays(employee,[after,before,stamp(next,'05:00:00'),before],config)
 expect(result.get(day)?.clockOut).toBe(before)
 expect(result.get(day)?.overtimeSeconds).toBe(43199)
 expect(result.get(next)?.clockIn).toBe(after)
 expect(result.get(next)?.earlyScans).toHaveLength(2)
})
it('links the previous year correctly and never invents checkout from the flag alone',()=>{
 const config=options();config.overnight.set(optionKey(employee,'2026-12-31'),{enabled:true,revision:1})
 expect(classifyTcfDays(employee,[stamp('2027-01-01','05:00:00')],config).get('2026-12-31')?.overtimeSeconds).toBe(39600)
 expect(classifyTcfDays(employee,[stamp('2026-12-31','08:30:00')],config).get('2026-12-31')).toMatchObject({clockOut:null,overtimeSeconds:0})
})
it.each([['17:29:59',null,0],['17:30:00','17:30:00',0],['18:00:00','18:00:00',0],['19:15:00','19:15:00',4500]])('preserves the same-day checkout and OT rule at %s',(last,out,ot)=>{
 const result=classifyTcfDays(employee,[stamp(day,'08:30:00'),stamp(day,last as string)],options()).get(day)!
 expect(result.clockOut).toBe(out?stamp(day,out as string):null);expect(result.overtimeSeconds).toBe(ot)
})
