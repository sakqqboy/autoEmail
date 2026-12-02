import { useNetworkDataSource } from '@renderer/state/networkDataSource'
import { useCanOperate } from '@renderer/state/programAccess'
import { programAccess } from '@shared/appControl'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus, RefreshCw, X } from 'lucide-react'
import { isNetworkFault, retainNetworkLive, NETWORK_DEVICE_KINDS, type NetworkLiveState, type NetworkDevice, type NetworkDeviceInput } from '@shared/networkMonitor'
import { NetworkInternetPanel, PrinterReadings } from '@renderer/components/NetworkInternetPanel'
import { OfficeRadioHistory } from '@renderer/components/OfficeRadioHistory'
import { HpeReadings } from '@renderer/components/NetworkHpe'
import { NetworkClientReadings } from '@renderer/components/NetworkClientReadings'
import { NETWORK_DEVICE_PHOTOS, SCANNER_DEVICE_PHOTOS, networkDevicePhoto } from '@renderer/assets/network-devices'
import { PageFrame } from '@renderer/components/PageFrame'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import { useAppControl } from '@renderer/state/appControl'
import { useNetworkMonitor } from '@renderer/state/networkMonitor'
import * as api from '@renderer/state/assetApi'
import './NetworkMonitorScreen.css'
import { NETWORK_TABS, OFFICE_SERVERS, networkTabForDevice, groupNetworkDevices, serverMembers, type NetworkTab } from '@shared/networkServers'
import { NetworkServerReadings } from '@renderer/components/NetworkServerReadings'
import { networkDeviceAttention } from '@shared/networkDeviceAttention'
import { dataServiceControlMode } from '@shared/dataServiceControl'
import { DataServiceRestart } from '@renderer/components/DataServiceRestart'

const labels={UP:'Online',WARNING:'Checking failure',DOWN:'Offline',STALE:'No recent result',PAUSED:'Paused'}
const deviceLabel=(row:NetworkDevice):string=>row.lastError==='This device is not managed by the connected HPE account.'?'Not in HPE':labels[row.status]
const time=(value:string|null):string=>value?new Date(value).toLocaleString('en-GB'):'Never'
const empty:NetworkDeviceInput={name:'',kind:'PRINTER',ip:'',method:'PING',port:null,location:'',configuration:'',enabled:true,intervalSeconds:60}
type Editor={id:number|null;input:NetworkDeviceInput}

export function NetworkMonitorScreen():React.JSX.Element {
  const {source,load,error,changing}=useNetworkDataSource()
  useEffect(()=>{void load()},[load])
  return <NetworkMonitorView key={`${source?.source}:${source?.revision}:${changing}`} sourceError={error}/>
}
function NetworkMonitorView({sourceError}:{sourceError:string|null}):React.JSX.Element {
  const {source,select,changing,load}=useNetworkDataSource()

  const localCanOperate = useCanOperate('network-monitor')
  const canOperate = localCanOperate && source?.readOnly === false && !changing
  const back=useModuleBackLabel(), close=useNavigation(state=>state.closeModule)
  const controls=useAppControl()
  const controlMode=dataServiceControlMode(source)
  const showDataServiceControl=controlMode==='local'&&canOperate&&controls.department==='it'
  const {rows:statusRows,loading:statusLoading,error:statusError,focusRequest,workingHours}=useNetworkMonitor()
  const focusedRevision=useRef(0)
  const [live,setLive]=useState<NetworkLiveState>({samples:[],printers:[],discovery:null,scanning:false,error:null})
  const [tab,setTab]=useState<NetworkTab>('internet')
  const [detail,setDetail]=useState<{tab:NetworkTab;rows:NetworkDevice[];error:string|null}|null>(null)
  const activeTab=useRef<NetworkTab|null>(tab)
  const fetchVersion=useRef(0)
  const rows=detail?.tab===tab?detail.rows:[]
  const loading=tab!=='internet'&&detail?.tab!==tab, error=detail?.tab===tab?detail.error:null
  const refresh=useCallback(async()=>{
    if(tab==='internet')return
    const version=++fetchVersion.current
    try{
      const result=await api.networkDevices(tab)
      if(activeTab.current===tab && version===fetchVersion.current)setDetail(result.ok?{tab,rows:result.value,error:null}:{tab,rows:[],error:result.error.message})
    }catch{if(activeTab.current===tab && version===fetchVersion.current)setDetail({tab,rows:[],error:'Device details could not be loaded.'})}
  },[tab])
  const [discoveryOpen,setDiscoveryOpen]=useState(false)
  const [expandedId,setExpandedId]=useState<number|null>(null)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[actionError,setActionError]=useState('')
  const [editor,setEditor]=useState<Editor|null>(null),[incident,setIncident]=useState<NetworkDevice|null>(null)
  const devicePath="office collector through the central database"
  const allowed=!!source && !changing && (source.readOnly || controls.loaded && programAccess('network-monitor', controls) !== 'none')
  useEffect(()=>{
    if(!focusRequest || focusRequest.revision===focusedRevision.current || !allowed) return
    const target=statusRows.find(row=>row.id===focusRequest.deviceId)
    if(!target)return
    const targetTab=networkTabForDevice(target)
    if(tab!==targetTab){setTab(targetTab);return}
    if(!rows.some(row=>row.id===target.id))return
    const preset=OFFICE_SERVERS.find(item=>(item.ips as readonly string[]).includes(target.ip))
    const displayTarget=preset?rows.find(row=>row.ip===preset.ips[0])??target:target
    if(expandedId!==displayTarget.id){setExpandedId(displayTarget.id);return}
    const device=document.getElementById(`network-device-${displayTarget.id}`)
    if(!device) return
    const frame=window.requestAnimationFrame(()=>{
      device.scrollIntoView({block:'center',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
      device.focus({preventScroll:true})
      focusedRevision.current=focusRequest.revision
      useNetworkMonitor.getState().consumeFocus(focusRequest.revision)
    })
    return ()=>window.cancelAnimationFrame(frame)
  },[focusRequest,rows,statusRows,allowed,expandedId,tab])
  useEffect(()=>{
    if(!allowed) return
    activeTab.current=tab
    let active=true,timer=0
    const unavailable=(message:string):void=>{
      if(active && source?.readOnly){setLive({samples:[],printers:[],discovery:null,scanning:false,error:message});return}
      if(active)setLive(current=>retainNetworkLive(current,{...current,error:message,
        internetSource:current.internetSource?{...current.internetSource,status:'stale',error:message}:undefined,
        connection:current.connection?{...current.connection,status:'unavailable',message}:undefined,
        monitor:current.monitor?{...current.monitor,status:'unavailable',error:message}:undefined}))
    }
    const read=async ():Promise<void>=>{
      try {
        {
          const [result]=await Promise.all([api.networkSection(tab,discoveryOpen),refresh()])
          if(active&&result.ok){setLive(current=>retainNetworkLive(current,result.value))}
          else if(active&&!result.ok)unavailable(result.error.message)
        }
      }catch{unavailable('The server could not refresh the office readings.')}
      if(active)timer=window.setTimeout(()=>void read(),5_000)
    }
    void read()
    return ()=>{active=false;activeTab.current=null;fetchVersion.current++;window.clearTimeout(timer)}
  },[allowed,tab,refresh,discoveryOpen])
  const action=async(work:()=>Promise<void>):Promise<void>=>{
    setBusy(true);setActionError('');setMessage('')
    try{await work()}catch(error){setActionError(error instanceof Error?error.message:'The action could not be completed.')}
    finally{setBusy(false)}
  }
  const grouped=groupNetworkDevices(rows)
  const summary=groupNetworkDevices(statusRows)
  const attentionById=new Map(rows.map(row=>{
    const members=serverMembers(row,rows),attention=networkDeviceAttention(row,live)
    const fault=members.find(member=>networkDeviceAttention(member,live).severity==='danger')
    return [row.id,fault&&fault.id!==row.id?{...networkDeviceAttention(fault,live),label:`${labels[fault.status]} · ${fault.ip.split('.').at(-1)}`,reasons:[`${fault.ip}: Device connection failed.`]}:attention]
  }))
  const visible=grouped
  const editDevice=(row:NetworkDevice):void=>setEditor({id:row.id,input:{name:row.name,kind:row.kind,ip:row.ip,method:row.method,port:row.port,location:row.location,configuration:row.configuration,enabled:row.enabled,intervalSeconds:row.intervalSeconds,rowVersion:row.rowVersion}})
  return <PageFrame back={{label:back,onClick:close}} title="Network Monitor" lede="Automatic device readings from the central database.">
    <section className="network-source" aria-label="Network Monitor data source">
      <label>Data source <select aria-label="Network Monitor data source" value={source?.source??'development'} disabled={!source?.canSelect||changing} onChange={event=>void select(event.target.value as 'development'|'production')}>
        {source?.canSelect?<option value="development">Development API</option>:null}
        <option value="production">{source?.canSelect ? 'Production · Read only' : 'Production'}</option>
      </select></label>
      <p>{source?.readOnly?'Shared office readings from Production. Refresh reads saved data only.':'Development readings and existing development tools.'}</p>
      {sourceError?<p role="alert">{sourceError} {!source?<button type="button" onClick={()=>void load()}>Reload data source</button>:null}</p>:null}
    </section>
    {!source||changing?<p>Loading data source…</p>:!allowed?<p role="alert">Only IT can access this program. It must also be enabled in App control.</p>:
      <div className="network-monitor">
        {controlMode && showDataServiceControl && <DataServiceRestart mode={controlMode} />}
        <nav className="network-tabs" role="tablist" aria-label="Network Monitor sections">{NETWORK_TABS.map((item,index)=><button key={item.id} id={`network-tab-${item.id}`} role="tab" aria-selected={tab===item.id} aria-controls={`network-panel-${item.id}`} tabIndex={tab===item.id?0:-1}
          onClick={()=>setTab(item.id)} onKeyDown={event=>{const next=event.key==='ArrowRight'?(index+1)%NETWORK_TABS.length:event.key==='ArrowLeft'?(index+NETWORK_TABS.length-1)%NETWORK_TABS.length:event.key==='Home'?0:event.key==='End'?NETWORK_TABS.length-1:null;if(next===null)return;event.preventDefault();const id=NETWORK_TABS[next].id;setTab(id);document.getElementById(`network-tab-${id}`)?.focus()}}>{item.label}</button>)}</nav>
        <section id="network-panel-internet" className="network-tab-panel" role="tabpanel" aria-labelledby="network-tab-internet" hidden={tab!=='internet'}>
        <NetworkInternetPanel active={tab==='internet'} live={live} workingHours={workingHours} deviceCounts={statusLoading||statusError?null:{all:summary.length,online:summary.filter(row=>serverMembers(row,statusRows).every(member=>member.status==='UP')).length,offline:summary.filter(row=>serverMembers(row,statusRows).some(isNetworkFault)).length}}/>
        {tab==='internet' && <OfficeRadioHistory history={live.officeRadioHistory} />}
        </section>
        <div className="network-monitor__toolbar" hidden={tab==='internet'}>
          <button disabled={busy} onClick={()=>void action(async()=>{const result=await api.networkSection(tab,discoveryOpen);if(activeTab.current!==tab)return;if(!result.ok)throw new Error(result.error.message);setLive(current=>retainNetworkLive(current,result.value));await refresh()})}><RefreshCw size={15} aria-hidden/>Refresh</button>
          <button disabled={!canOperate||busy||live.scanning} onClick={()=>void action(async()=>{const queued=await api.requestNetworkDiscovery();if(!queued.ok)throw new Error(queued.error.message);const result=await api.networkSection(tab,true);if(activeTab.current!==tab)return;if(!result.ok)throw new Error(result.error.message);setLive(result.value);setDiscoveryOpen(true)})}>{live.scanning?'Scanning office LAN…':'Scan office LAN'}</button>
          <button className="network-monitor__primary" disabled={!canOperate} onClick={()=>setEditor({id:null,input:{...empty}})}><Plus size={16} aria-hidden/>Add device</button>
        </div>
        {error||actionError?<p className="network-monitor__error" role="alert">{actionError||error}</p>:null}
        {message?<p role="status">{message}</p>:null}
        {live.error&&tab!=='devices'&&(tab!=='internet'||live.monitor?.status!=='online')?<p role="alert" className="network-monitor__error">{live.error}</p>:null}
        {live.scanning?<p role="status">The {devicePath} is discovering office devices. Existing device settings are preserved.</p>:null}
        {loading?<p role="status">Loading devices…</p>:null}
        {(['devices','office','servers'] as const).map(group=>{const infrastructure=group==='devices';return <section className="network-group network-tab-panel" key={group} id={`network-panel-${group}`} role="tabpanel" aria-labelledby={`network-tab-${group}`} hidden={tab!==group}>
          <header className="network-section"><div><span className="network-section__eyebrow">{infrastructure?'INTERNET DEVICES':group==='servers'?'OFFICE SERVERS':'OFFICE DEVICES'}</span><h2>{infrastructure?'Switches, routers & access points':group==='servers'?'Servers':'Printers & office devices'}</h2></div>
          </header>
          {infrastructure?<><p className="network-monitor__footnote" role="status">{live.hpe?.connected?`HPE Instant On · ${live.hpe.devices.length} managed devices · ${live.hpe.syncing?'Updating…':`Last update: ${time(live.hpe.lastSyncAt)}`}`:live.hpe?'The saved HPE account needs attention.':'Reading HPE Instant On automatically…'} · The office collector uploads HPE status automatically.</p>
            {live.hpe?.error?<p className="network-monitor__error" role="alert">{live.hpe.error}</p>:null}
            {live.hpe?.uplinks.filter(u=>!statusRows.some(r=>r.ip===u.ip)).map(u=><div className="network-hpe-uplink" key={u.ip}><span>HPE reports an unmanaged uplink: <strong>{u.name}</strong> · {u.ip}</span><button disabled={!canOperate} onClick={()=>setEditor({id:null,input:{...empty,name:u.name,kind:'SWITCH',ip:u.ip,configuration:`Reported uplink from HPE · ${u.mac}\nVerify the device type and settings.`}})}>Review & add</button></div>)}</>:null}
        <div className="network-monitor__devices">
          {visible.filter(row=>networkTabForDevice(row)===group).map(row=>{const attention=attentionById.get(row.id)!;const alarm=attention.severity==='danger'?' network-alarm':attention.severity==='warning'?' network-caution':'';const showAddress=infrastructure||row.kind==='PRINTER'||row.kind==='FINGER_SCANNER'||group==='servers';return <article id={`network-device-${row.id}`} tabIndex={-1} aria-label={`${row.name} device`}
            data-attention={attention.severity} className={`network-device network-device--${row.kind.toLowerCase()}${alarm}${group==='servers'?' network-device--server-card':''}${expandedId===row.id?' network-device--expanded':''}`} key={row.id}>
            <button type="button" className="network-device__toggle" aria-expanded={expandedId===row.id} aria-controls={`network-device-details-${row.id}`}
              aria-label={`${NETWORK_DEVICE_KINDS[row.kind]} · ${row.name}${showAddress?` · IP ${row.ip} · Location ${row.location||'Not set'}`:''} · ${attention.label??deviceLabel(row)} · ${expandedId===row.id?'Hide':'Show'} details`} title={expandedId===row.id?'Hide device details':'Show device details'}
              onClick={()=>setExpandedId(current=>current===row.id?null:row.id)}>
              <span className="network-device__photo" title={row.kind==='FINGER_SCANNER'&&SCANNER_DEVICE_PHOTOS[row.ip]?networkDevicePhoto(row).author:`Representative ${NETWORK_DEVICE_KINDS[row.kind].toLowerCase()} photograph`}><img src={networkDevicePhoto(row).src} alt="" loading="lazy" draggable={false}/></span>
              <span className="network-device__heading"><small>{NETWORK_DEVICE_KINDS[row.kind]}</small><span className="network-device__name" title={row.name}>{row.name}</span>
                {showAddress?<span className="network-device__address"><span>IP <code>{row.ip}</code></span><span title={`Location: ${row.location||'Not set'}`}>Location · {row.location||'Not set'}</span></span>:null}</span>
              <span className={`network-status network-status--${row.status.toLowerCase()}`}>{attention.label??deviceLabel(row)}</span>
            </button>
            {group==='servers'?<NetworkServerReadings expanded={expandedId===row.id} onEdit={editDevice} onFollowup={setIncident} device={row} rows={rows} readings={live.servers??[]} pathReady={live.monitor?.status==='online'&&(!live.connection||live.connection.status==='ready')}/>:null}
            <div id={`network-device-details-${row.id}`} className="network-device__details" hidden={expandedId!==row.id}>
            {expandedId===row.id?<>
            {attention.reasons.length?<p className={`network-device__attention network-device__attention--${attention.severity}`} role="status">{attention.reasons.join(' ')}</p>:null}
            {row.kind==='FINGER_SCANNER'?<p className="network-monitor__footnote">{row.ip==='192.168.10.10'?'IAPF · Independent site connection.':'TCF · Office collector.'} Connectivity and attendance use separate local queues and upload to the central database.</p>:null}
            <dl><div><dt>IP / source</dt><dd><code>{row.ip}{!infrastructure&&row.method==='TCP'?`:${row.port}`:''}</code> · {infrastructure?'HPE Instant On':row.method==='PING'?'Ping':'TCP'}</dd></div>
              <div><dt>Location</dt><dd>{row.location||'Not set'}</dd></div><div><dt>Last checked</dt><dd>{time(row.lastCheckedAt)}</dd></div>
              <div><dt>{infrastructure?'Update interval':'Response / interval'}</dt><dd>{infrastructure?'Automatic · 60s':`${row.status==='UP'&&row.latencyMs!==null?`${row.latencyMs} ms`:'—'} / ${row.intervalSeconds}s`}</dd></div></dl>
            {row.lastError && row.status!=='PAUSED'?<p className="network-device__fault">{infrastructure?'HPE status':'Last probe'}: {row.lastError}</p>:null}
            {row.kind==='PRINTER'?<PrinterReadings reading={live.printers.find(p=>p.ip===row.ip)}/>:null}
            <NetworkClientReadings device={row} hpe={live.hpe} readError={live.error}/>
            <HpeReadings device={live.hpe?.devices.find(d=>d.siteId===row.hpeSiteId&&d.id===row.hpeRemoteId&&d.ip===row.ip&&d.kind===row.kind)} at={live.error||!live.hpe?.connected||live.hpe.error?null:live.hpe.lastSyncAt} showConfiguration/>
            {row.incidentId?<div className="network-device__incident"><strong>Incident #{row.incidentId} · {row.acknowledgedAt?'Acknowledged':'Needs attention'}</strong><span>Opened {time(row.incidentOpenedAt)}</span>{row.incidentNote?<p>{row.incidentNote}</p>:null}</div>:null}
            {row.configuration?<details open><summary>Configuration notes</summary><pre>{row.configuration}</pre></details>:null}

            <footer><button disabled={!canOperate||busy} onClick={()=>editDevice(row)}>Edit device</button>
              {row.incidentId?<button disabled={!canOperate} onClick={()=>setIncident(row)}>Record follow-up</button>:null}</footer>
            </>:null}</div>
          </article>})}
        </div>
        {!visible.some(row=>networkTabForDevice(row)===group)?<p className="network-monitor__footnote">{infrastructure?'No Internet devices registered yet. HPE devices are imported automatically.':'No devices registered in this section.'}</p>:null}
        </section>})}
        {tab==='devices'?<p className="network-monitor__footnote">Switch, router and access point status comes from HPE Instant On. Devices outside the connected account are marked Not in HPE. This page receives the collector snapshots from the central database only.</p>:null}
        <p className="network-monitor__footnote" hidden={tab==='internet'||tab==='devices'}>Office Collector uploads office LAN measurements to the central database. Collection continues when this screen closes.</p>
        <details className="network-monitor__credits" hidden={tab==='internet'}><summary>Device photo credits</summary><p>Selected device photographs; actual models may differ. Images are bundled with the application.</p>
          {Object.entries(NETWORK_DEVICE_PHOTOS).map(([kind,photo])=><p key={kind}>{photo.source?<a href={photo.source} target="_blank" rel="noreferrer">{NETWORK_DEVICE_KINDS[kind as NetworkDeviceInput['kind']]}</a>:NETWORK_DEVICE_KINDS[kind as NetworkDeviceInput['kind']]} · {photo.author}{photo.license?<>{' · '}{photo.licenseUrl?<a href={photo.licenseUrl} target="_blank" rel="noreferrer">{photo.license}</a>:photo.license}</>:null}</p>)}
          {Object.entries(SCANNER_DEVICE_PHOTOS).map(([ip,photo])=><p key={ip}>Finger scanner · {ip} · {photo.author}</p>)}
        </details>
        {editor?<DeviceEditor editor={editor} onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);void refresh()}}/>:null}

        {incident?<IncidentEditor device={incident} onClose={()=>setIncident(null)} onSaved={()=>{setIncident(null);void refresh()}}/>:null}
        {discoveryOpen?<MonitorDialog title="Office LAN discovery" onClose={()=>setDiscoveryOpen(false)}><p>{live.scanning?`Scanning ${live.monitor?.subnet??'192.168.1.0/24'} from the ${devicePath}…`:live.discovery?`Scanned ${time(live.discovery.scannedAt)} · ${live.discovery.ranges.join(', ')}`:'No office scan results yet.'}</p>
          <p>Devices that block Ping or have no management IP may be missing. Review detected office devices before adding them. This computer’s network and default gateway are not imported.</p>
          <div className="network-discovery">{live.discovery?.devices.map(device=><article key={device.ip}><div><strong>{device.name}</strong><code>{device.ip}</code><small>{device.evidence}</small></div><button disabled={!canOperate||statusRows.some(row=>row.ip===device.ip)} onClick={()=>{const {evidence:_,...input}=device;setDiscoveryOpen(false);setEditor({id:null,input})}}>{statusRows.some(row=>row.ip===device.ip)?'Registered':'Review & add'}</button></article>)}</div>
        </MonitorDialog>:null}
      </div>}
  </PageFrame>
}

function MonitorDialog({title,onClose,children}:{title:string;onClose():void;children:React.ReactNode}):React.JSX.Element {
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{ref.current?.showModal()},[])
  return <dialog ref={ref} className="network-dialog" onCancel={event=>{event.preventDefault();onClose()}} aria-labelledby="network-dialog-title">
    <header><h2 id="network-dialog-title">{title}</h2><button type="button" aria-label="Close dialog" onClick={onClose}><X size={20}/></button></header>{children}
  </dialog>
}
function DeviceEditor({editor,onClose,onSaved}:{editor:Editor;onClose():void;onSaved():void}):React.JSX.Element {
  const [input,setInput]=useState(editor.input),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const patch=(next:Partial<NetworkDeviceInput>):void=>setInput(current=>({...current,...next}))
  return <MonitorDialog title={editor.id===null?'Add network device':'Edit network device'} onClose={()=>{if(!busy)onClose()}}>
    <form className="network-form" onSubmit={event=>{event.preventDefault();void(async()=>{
      setBusy(true);setError('')
      try{const result=await api.saveNetworkDevice(editor.id,input);if(!result.ok)throw new Error(result.error.message);onSaved()}
      catch(error){setError(error instanceof Error?error.message:'The device could not be saved.')}finally{setBusy(false)}
    })()}}>
      <label>Device name<input required maxLength={120} value={input.name} onChange={e=>patch({name:e.target.value})}/></label>
      <label>Device type<select value={input.kind} onChange={e=>patch({kind:e.target.value as NetworkDeviceInput['kind']})}>{Object.entries(NETWORK_DEVICE_KINDS).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>Private IPv4 address<input required maxLength={15} placeholder="192.168.1.50" value={input.ip} onChange={e=>patch({ip:e.target.value})}/></label>
      <label>Check method<select value={input.method} onChange={e=>patch({method:e.target.value as 'PING'|'TCP',port:e.target.value==='TCP'?443:null})}><option value="PING">Ping (ICMP)</option><option value="TCP">TCP port</option></select></label>
      {input.method==='TCP'?<label>TCP port<input type="number" required min={1} max={65535} value={input.port??''} onChange={e=>patch({port:Number(e.target.value)})}/></label>:null}
      <label>Check interval (seconds)<input type="number" required min={30} max={3600} value={input.intervalSeconds} onChange={e=>patch({intervalSeconds:Number(e.target.value)})}/></label>
      <label>Location<input maxLength={200} value={input.location} onChange={e=>patch({location:e.target.value})}/></label>
      <label className="network-form__wide">Configuration notes<textarea rows={5} maxLength={6000} placeholder="Model, subnet, gateway, DNS, VLAN and service settings" value={input.configuration} onChange={e=>patch({configuration:e.target.value})}/></label>
      <label className="network-form__check"><input type="checkbox" checked={input.enabled} onChange={e=>patch({enabled:e.target.checked})}/>Enable monitoring for this device</label>
      {error?<p className="network-monitor__error network-form__wide" role="alert">{error}</p>:null}
      <footer><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="network-monitor__primary" disabled={busy}>{busy?'Saving…':'Save device'}</button></footer>
    </form>
  </MonitorDialog>
}
function IncidentEditor({device,onClose,onSaved}:{device:NetworkDevice;onClose():void;onSaved():void}):React.JSX.Element {
  const [note,setNote]=useState(device.incidentNote??''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  return <MonitorDialog title={`Follow-up · ${device.name}`} onClose={()=>{if(!busy)onClose()}}><form className="network-form network-form--single" onSubmit={event=>{
    event.preventDefault();setBusy(true);setError('');void api.acknowledgeNetworkIncident(device.incidentId!,note).then(result=>{
      if(result.ok)onSaved();else setError(result.error.message)
    }).finally(()=>setBusy(false))
  }}><p>Record who is investigating and the next action. The incident remains open until a successful connection check.</p>
    <label>Follow-up notes<textarea required maxLength={2000} rows={5} value={note} onChange={e=>setNote(e.target.value)}/></label>
    {error?<p role="alert">{error}</p>:null}<footer><button disabled={busy}>{busy?'Saving…':'Acknowledge and save'}</button></footer></form></MonitorDialog>
}
