import {afterEach,expect,it,vi} from 'vitest'
import {resetAttendanceDay,watchAttendanceDay} from '../src/shared/attendanceDay'
import type {WorkforcePresenceSummary} from '../src/shared/workforcePresence'
afterEach(()=>vi.useRealTimers())
const previous:WorkforcePresenceSummary={workDate:'2026-11-16',present:1,total:47,unmatchedScans:1,
 arrivals:[{employeeId:'missing-out',employeeCode:'TEST',fullName:'Fixture',firstScanAt:'2026-11-16T08:00:00+07:00',rank:1,points:5}],
 departures:[],pendingReviews:[{employeeId:'fixture',employeeCode:'TEST',fullName:'Fixture',scannedAt:'2026-11-16T05:00:00+07:00'}],recognition:null,status:'live',updatedAt:'2026-11-16T16:59:59Z',message:null,sources:[]}
it.each([
 ['2026-11-16T23:59:59.999+07:00','2026-11-17'],
 ['2026-12-31T23:59:59.999+07:00','2027-01-01']
])('resets an open Home counter precisely at Bangkok midnight from %s',(now,next)=>{
 vi.useFakeTimers();vi.setSystemTime(new Date(now))
 let display=structuredClone(previous)
 const changed=vi.fn(()=>{display=resetAttendanceDay(display,next)!})
 const watch=watchAttendanceDay(changed)
 expect(changed).not.toHaveBeenCalled();expect(display.present).toBe(1)
 vi.advanceTimersByTime(1)
 expect(changed).toHaveBeenCalledOnce()
 expect(display).toMatchObject({workDate:next,present:0,total:47,arrivals:[],departures:[],pendingReviews:[],unmatchedScans:0,status:'stale'})
 expect(previous.arrivals).toHaveLength(1)
 watch.stop()
})
it('checks the date immediately after resume and does not reset again on repeated focus',()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-16T23:00:00+07:00'))
 const changed=vi.fn(),watch=watchAttendanceDay(changed)
 vi.setSystemTime(new Date('2026-11-17T08:00:00+07:00'));watch.check();watch.check()
 expect(changed).toHaveBeenCalledOnce()
 vi.advanceTimersByTime(16*3600000);expect(changed).toHaveBeenCalledTimes(2)
 watch.stop()
})
it('removes the day timer when Home unmounts',()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-16T23:59:00+07:00'))
 const changed=vi.fn(),watch=watchAttendanceDay(changed);watch.stop()
 vi.advanceTimersByTime(60000);watch.check();expect(changed).not.toHaveBeenCalled()
})
