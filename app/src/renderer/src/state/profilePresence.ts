import {useEffect,useState} from 'react'
import {PRESENCE_CHANGED_EVENT,type PresenceStatus} from '@shared/presence'
import {chatPresence,setChatPresence} from './assetApi'

/** The saved preference never lights an avatar without a confirmed live lease. */
export function useProfilePresence(employeeId:string){
 const [presence,setPresence]=useState<PresenceStatus>('offline')
 const [preference,setPreference]=useState<PresenceStatus>('online')
 useEffect(()=>{
  let cancelled=false,running=false
  setPresence('offline');setPreference('online')
  const refresh=async()=>{
   if(!employeeId||running)return
   running=true
   try{
    const result=await chatPresence()
    if(cancelled)return
    setPresence(result.ok?result.value.status:'offline')
    if(result.ok)setPreference(result.value.preference)
   }catch{if(!cancelled)setPresence('offline')}finally{running=false}
  }
  const update=()=>{void refresh()}
  update();const timer=window.setInterval(update,10000)
  window.addEventListener(PRESENCE_CHANGED_EVENT,update)
  return ()=>{cancelled=true;window.clearInterval(timer);window.removeEventListener(PRESENCE_CHANGED_EVENT,update)}
 },[employeeId])
 const selectPresence=(next:PresenceStatus):void=>{
  void setChatPresence(next).then(result=>{
   if(result.ok){setPresence(result.value.status);setPreference(result.value.preference)}else setPresence('offline')
  }).catch(()=>setPresence('offline'))
 }
 return {presence,preference,selectPresence}
}
