import {it,expect} from 'vitest'
import {summarizeTcfDay} from '../../src/modules/workforce/scan-day.ts'
const day='2026-11-16',stamp=(time:string)=>Date.parse(day+'T'+time+'+07:00')
it.each([
 ['17:29:59',null,0],['17:30:00','17:30:00',0],['17:59:59','17:59:59',0],
 ['18:00:00','18:00:00',0],['18:00:01','18:00:01',1],['19:15:00','19:15:00',4500]
])('classifies %s by the Bangkok checkout and OT boundaries',(last,out,ot)=>{
 expect(summarizeTcfDay(day,[stamp('08:30:00'),stamp(last as string)])).toMatchObject({clockIn:stamp('08:30:00'),clockOut:out?stamp(out as string):null,overtimeSeconds:ot})
})
it('uses the latest distinct scan without adding repeated scans or the 17:30–18:00 gap to OT',()=>{
 expect(summarizeTcfDay(day,['19:15:00','08:30:00','17:30:00','19:15:00','18:00:00'].map(stamp))).toMatchObject({clockOut:stamp('19:15:00'),overtimeSeconds:4500})
})
it('keeps an evening-only scan as checkout with missing clock-in',()=>{
 expect(summarizeTcfDay(day,[stamp('19:15:00')])).toMatchObject({clockIn:null,clockOut:stamp('19:15:00'),overtimeSeconds:4500})
})
it('does not infer checkout from a morning-only scan or borrow scans from another day',()=>{
 expect(summarizeTcfDay(day,[stamp('08:30:00'),Date.parse('2026-11-17T00:10:00+07:00'),NaN])).toMatchObject({clockIn:stamp('08:30:00'),clockOut:null,overtimeSeconds:0})
})
