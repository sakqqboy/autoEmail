import {bangkokDateKey} from './companyCalendar'
import type {WorkforcePresenceSummary} from './workforcePresence'

/** Schedule the day boundary itself; focus/resume may also call check(). */
export function watchAttendanceDay(changed:()=>void){
 let day=bangkokDateKey(),closed=false,timer:ReturnType<typeof setTimeout>
 const check=()=>{
  if(closed)return
  const current=bangkokDateKey()
  if(current!==day){day=current;changed()}
  clearTimeout(timer)
  timer=setTimeout(check,Math.max(1,Date.parse(day+'T00:00:00+07:00')+86400000-Date.now()))
 }
 check()
 return {check,stop:()=>{closed=true;clearTimeout(timer)}}
}

/** Reset only today's display. The scan ledger and historical reports stay intact. */
export function resetAttendanceDay(previous:WorkforcePresenceSummary|null,workDate:string):WorkforcePresenceSummary|null{
 return previous?{...previous,workDate,present:0,arrivals:[],departures:[],pendingReviews:[],unmatchedScans:0,
  updatedAt:null,status:'stale',message:'New day. Refreshing today’s attendance.'}:null
}
