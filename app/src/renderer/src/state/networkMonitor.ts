import { create } from 'zustand'
import type { NetworkStatusRow } from '@shared/networkMonitor'
import { isNetworkFault, networkOfficeTime } from '@shared/networkMonitor'
import { useAuth } from './auth'
import * as api from './assetApi'

interface NetworkState {
  rows: NetworkStatusRow[]
  loading: boolean
  error: string | null
  workingHours: boolean
  workday: string
  focusRequest: { deviceId: number; revision: number } | null
  updateClock(): void
  focusDevice(deviceId: number): void
  consumeFocus(revision:number):void
  refresh(): Promise<void>
  clear(): void
}
let generation=0
let pending=false
let focusRevision=0
export const useNetworkMonitor=create<NetworkState>((set)=>({
  rows:[],loading:true,error:null,...networkOfficeTime(),focusRequest:null,
  updateClock() { const clock=networkOfficeTime();set(state=>state.workingHours===clock.workingHours && state.workday===clock.workday?state:clock) },
  focusDevice(deviceId) { set({focusRequest:{deviceId,revision:++focusRevision}}) },
  consumeFocus(revision){set(state=>state.focusRequest?.revision===revision?{focusRequest:null}:state)},
  clear() { generation++;pending=false;set({rows:[],loading:true,error:null,focusRequest:null,...networkOfficeTime()}) },
  async refresh() {
    if(pending) return
    const owner=useAuth.getState().session?.user.id, current=generation
    if(!owner) return
    pending=true
    try {
      const result=await api.networkStatusRows()
      if(current!==generation || useAuth.getState().session?.user.id!==owner) return
      set(state=>result.ok?JSON.stringify(state.rows)===JSON.stringify(result.value)?state.loading||state.error?{loading:false,error:null}:state:
        {rows:result.value,loading:false,error:null}:{rows:[],loading:false,error:result.error.message})
    } catch {
      if(current===generation && useAuth.getState().session?.user.id===owner) set({rows:[],loading:false,error:'Network Monitor could not load the latest device status.'})
    } finally { if(current===generation) pending=false }
  }
}))

/** The entrance warns until connection recovery, including acknowledged faults. */
export const useNetworkAlarm = (): boolean => useNetworkMonitor(state=>state.workingHours && state.rows.some(isNetworkFault))
