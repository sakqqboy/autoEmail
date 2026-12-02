import { ipcMain } from 'electron'
import type { NetworkLiveState, NetworkAgentState } from '../../shared/networkMonitor'
import type { IpcResult } from '../../shared/types'
import { networkDataSource, selectNetworkDataSource } from '../network-monitor/data-source'
import { assetApiUrl, requestFromRenderer, usesProductionData } from '../api/tcf-asset'
import { requireSignedIn } from '../auth/session'
import { requireProgramAccess } from '../auth/program-access'
import { changeDataServiceCredentials, dataServiceCommand, listDataServices, restartDataService } from '../network-monitor/data-service-control'

/** Viewer transport only. Collection and its credentials belong to the office program. */
export async function registerNetworkMonitorHandlers():Promise<void>{
 if (!usesProductionData()) {
  ipcMain.handle('data-service:list', () => listDataServices())
  ipcMain.handle('data-service:command', (_event, id: unknown) => dataServiceCommand(id))
  ipcMain.handle('data-service:restart', (_event, id: unknown, generation: unknown, password: unknown) => restartDataService(id, generation, password))
  ipcMain.handle('data-service:credentials', (_event, id: unknown, generation: unknown, password: unknown, username: unknown, replacement: unknown) =>
    changeDataServiceCredentials(id, generation, password, username, replacement))
 }
 const trusted=async()=>{const id=requireSignedIn().user.id;if(!networkDataSource(assetApiUrl()).readOnly)await requireProgramAccess('network-monitor');if(requireSignedIn().user.id!==id)throw new Error('Please sign in again.');return id;}
 const current=(id:string)=>{if(requireSignedIn().user.id!==id)throw new Error('Please sign in again.');}
 const failed=(e:unknown):IpcResult<never>=>({ok:false,error:{message:e instanceof Error?e.message:'Central network readings are unavailable.'}})
 ipcMain.handle('network-monitor:source',async()=>{try{requireSignedIn();return {ok:true,value:networkDataSource(assetApiUrl())};}catch(e){return failed(e);}})
 ipcMain.handle('network-monitor:set-source',async(_event,source:unknown)=>{try{requireSignedIn();return {ok:true,value:selectNetworkDataSource(source,assetApiUrl())};}catch(e){return failed(e);}})
 ipcMain.handle('network-monitor:live',async(_event,rescan:unknown):Promise<IpcResult<NetworkLiveState>>=>{
  try{const id=await trusted();if(rescan===true){if(networkDataSource(assetApiUrl()).readOnly)throw new Error('Production Network Monitor is read-only.');await requireProgramAccess('network-monitor',true);current(id);await requestFromRenderer({method:'POST',path:'/network-monitor/discovery',body:{}});}
   current(id);const value=await requestFromRenderer<NetworkLiveState>({path:'/network-monitor/live'});current(id);return {ok:true,value};
  }catch(e){return failed(e);}
 })
 ipcMain.handle('network-monitor:connection',async()=>{try{await trusted();return {ok:true,value:{environment:'production',mode:'production',interfaceName:null,status:'ready',message:'Readings are received from the central database.'}};}catch(e){return failed(e);}})
 for(const name of ['set-connection','connect-vpn','disconnect-vpn','hpe','manage'])ipcMain.handle('network-monitor:'+name,async()=>{try{await trusted();throw new Error('Configure device connections in the office collector. This app reads central data only.');}catch(e){return failed(e);}})
 for(const action of ['state','start','stop'])ipcMain.handle('network-monitor:'+action,async():Promise<IpcResult<NetworkAgentState>>=>{
  try{const id=await trusted();if(action==='stop')throw new Error('Stop collection on the office computer.');const live=await requestFromRenderer<NetworkLiveState>({path:'/network-monitor/live'});current(id);return {ok:true,value:{enabled:live.monitor?.enabled??false,busy:live.scanning,lastRunAt:live.monitor?.lastRunAt??null,error:live.error}};}catch(e){return failed(e);}
 })
}
