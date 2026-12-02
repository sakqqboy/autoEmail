/** Owner's TCF day rule, using Bangkok calendar days and the original timestamps. */
export function summarizeTcfDay(date:string, stamps:Iterable<number>){
 const start=Date.parse(date+'T00:00:00+07:00'),end=start+86400000
 const checkout=start+(17*60+30)*60000,otStart=start+18*3600000
 const ordered=[...new Set(stamps)].filter(at=>Number.isFinite(at)&&at>=start&&at<end).sort((a,b)=>a-b)
 const first=ordered[0]??null,last=ordered.at(-1)??null
 const clockIn=first!==null&&first<checkout?first:null
 const clockOut=last!==null&&last>=checkout?last:null
 return {first,last,clockIn,clockOut,
  overtimeSeconds:clockOut===null?0:Math.max(0,Math.floor((clockOut-otStart)/1000))}
}
