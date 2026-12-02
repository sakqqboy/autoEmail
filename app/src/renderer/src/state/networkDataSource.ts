import { create } from 'zustand'
import type { NetworkDataSource, NetworkDataSourceId } from '@shared/networkDataSource'
import { useNetworkMonitor } from './networkMonitor'

let generation=0
interface SourceState {
  source: NetworkDataSource|null
  error: string|null
  changing: boolean
  load(): Promise<void>
  select(source: NetworkDataSourceId): Promise<void>
  reset(): void
}
export const useNetworkDataSource=create<SourceState>((set)=>({
  source:null,error:null,changing:false,
  reset(){generation++;set({source:null,error:null,changing:false});useNetworkMonitor.getState().clear()},
  async load(){
    const current=++generation
    try{
      const result=await window.api.networkMonitor.source()
      if(current===generation)set(result.ok?{source:result.value,error:null}:{source:null,error:result.error.message})
    }catch{if(current===generation)set({source:null,error:'The data source could not be read.'})}
  },
  async select(source){
    const current=++generation
    set({changing:true,error:null});useNetworkMonitor.getState().clear()
    try{
      const result=await window.api.networkMonitor.setSource(source)
      if(current===generation)set(result.ok?{source:result.value,error:null}:{source:null,error:result.error.message})
    }catch{if(current===generation)set({source:null,error:'The data source could not be changed. Reload the source before continuing.'})}
    finally{if(current===generation)set({changing:false})}
  }
}))
