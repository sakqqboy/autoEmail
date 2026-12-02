import { useNetworkDataSource } from '@renderer/state/networkDataSource'
import { programAccess } from '@shared/appControl'
import { useEffect, useRef } from 'react'
import { networkFaultNotices } from '@shared/networkMonitor'
import { useAppControl } from '@renderer/state/appControl'
import { useNetworkMonitor } from '@renderer/state/networkMonitor'
import { useNotifications } from '@renderer/state/notifications'
import { useNavigation } from '@renderer/state/navigation'
import { notifySystem } from '@renderer/state/systemNotifications'
import { playInterfaceSound } from '@renderer/state/interactionFeedback'

/** Keep monitoring continuously; raise alerts only during Bangkok office hours. */
export function NetworkMonitorNotifications({userId}:{userId:string}):null {
  const controls=useAppControl()
  const {source,load,reset,changing}=useNetworkDataSource()
  useEffect(()=>{reset();if(userId)void load();return reset},[userId,load,reset])
  const {rows,error,workingHours,workday}=useNetworkMonitor()
  const delivered=useRef(new Set<string>())
  const allowed=!!source && !changing && (source.readOnly || controls.loaded && programAccess('network-monitor',controls) !== 'none')
  useEffect(()=>{
    useNetworkMonitor.getState().clear()
    useNotifications.getState().replace('network',[])
    delivered.current=new Set()
    if(!allowed || !userId) return
    try {
      const saved:unknown=JSON.parse(localStorage.getItem(`tcf-connect:network-alerts:${userId}`)??'[]')
      if(Array.isArray(saved)) delivered.current=new Set(saved.filter((id):id is string=>typeof id==='string'))
    } catch { /* Session deduplication still works if storage is unavailable. */ }
    let stopped=false, timer=0
    const poll=async ():Promise<void>=>{
      await useNetworkMonitor.getState().refresh()
      if(!stopped) timer=window.setTimeout(()=>void poll(),10_000)
    }
    const clock=window.setInterval(()=>useNetworkMonitor.getState().updateClock(),1000)
    void poll()
    return ()=>{ stopped=true;window.clearTimeout(timer);window.clearInterval(clock);useNetworkMonitor.getState().clear();useNotifications.getState().replace('network',[]) }
  },[allowed,userId,source?.source,source?.revision])

  useEffect(()=>{
    if(rows!==useNetworkMonitor.getState().rows) return
    if(!allowed || !workingHours || !userId) { useNotifications.getState().replace('network',[]);return }
    const open=():void=>useNavigation.getState().openModule('network-monitor')
    const faults=networkFaultNotices(rows,{workingHours,workday})
    const notices=faults.map(({deviceId,...notice})=>({...notice,open:()=>{
      useNetworkMonitor.getState().focusDevice(deviceId)
      open()
    }}))
    const stale=rows.filter(row=>row.status==='STALE')
    if(stale.length) notices.push({id:`network:stale:${workday}`,title:'Monitoring needs attention',message:`${stale.length} devices have no recent result. Check the monitoring computer.`,open})
    if(error) notices.push({id:`network:service:${workday}`,title:'Network Monitor unavailable',message:'The latest device status could not be loaded.',open})
    useNotifications.getState().replace('network',notices)
    if(faults.some(notice=>!delivered.current.has(notice.id))) {
      playInterfaceSound('request');notifySystem('network')
      faults.forEach(notice=>delivered.current.add(notice.id))
      const ids=[...delivered.current].slice(-1000)
      delivered.current=new Set(ids)
      try { localStorage.setItem(`tcf-connect:network-alerts:${userId}`,JSON.stringify(ids)) } catch { /* Keep session state. */ }
    }
  },[allowed,userId,rows,error,workingHours,workday])
  return null
}
