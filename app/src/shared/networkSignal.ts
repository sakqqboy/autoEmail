import type { InternetSample } from './networkMonitor'

export const SIGNAL_WINDOW_MS=300_000
// Buffer two samples so the leading edge can move between measured points.
export const SIGNAL_DELAY_MS=10_000
export const SIGNAL_LEFT=50,SIGNAL_RIGHT=940,SIGNAL_BOTTOM=150,SIGNAL_HEIGHT=125
export const SIGNAL_PIXELS_PER_MS=(SIGNAL_RIGHT-SIGNAL_LEFT)/SIGNAL_WINDOW_MS
export interface SignalPoint {at:number;x:number;latency:number|null}
export interface SignalTrace {anchor:number;points:SignalPoint[];path:string;max:number}
export function signalTrace(samples:InternetSample[]):SignalTrace {
  const points:SignalPoint[]=[]
  for(const sample of samples){
    const at=Date.parse(sample.at)
    if(!Number.isFinite(at)||at<=(points.at(-1)?.at??-Infinity))continue
    points.push({at,x:0,latency:sample.reachable&&sample.latencyMs!==null&&Number.isFinite(sample.latencyMs)&&sample.latencyMs>=0?sample.latencyMs:null})
  }
  const anchor=points[0]?.at??0
  let path=''
  points.forEach((point,index)=>{
    point.x=(point.at-anchor)*SIGNAL_PIXELS_PER_MS
    const previous=points[index-1]
    if(point.latency!==null)path+=`${!previous||previous.latency===null||point.at-previous.at>15_000?'M':'L'}${point.x},${-point.latency} `
  })
  return {anchor,points,path,max:Math.max(100,Math.ceil(Math.max(0,...points.map(p=>p.latency??0))/100)*100)}
}
/** Interpolation is display-only. Never invent a reading beyond the last measurement. */
export function signalHead(trace:SignalTrace,at:number):{x:number;latency:number}|null {
  let previous:SignalPoint|undefined
  for(const point of trace.points){
    if(point.at>at){
      if(!previous||previous.latency===null||point.latency===null||point.at-previous.at>15_000)return null
      const t=(at-previous.at)/(point.at-previous.at)
      return {x:previous.x+(point.x-previous.x)*t,latency:previous.latency+(point.latency-previous.latency)*t}
    }
    previous=point
  }
  return previous&&previous.latency!==null&&at-previous.at<=15_000?{x:previous.x,latency:previous.latency}:null
}
