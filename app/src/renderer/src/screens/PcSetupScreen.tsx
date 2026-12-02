import { PcAssetDialog } from '@renderer/components/PcAssetDialog'
import { useEffect, useState } from 'react'
import { HardDrive, MonitorCog } from 'lucide-react'
import { pcApplications, pcDepartments, pcPlan, type PcDepartment, type PcRequest, type PcState, type PcAssetReview, type PcAssetSaved } from '@shared/pcSetup'
import { PageFrame } from '@renderer/components/PageFrame'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import { useCanOperate } from '@renderer/state/programAccess'
import './PcSetupScreen.css'

export function PcSetupScreen() {
  const [review,setReview]=useState<PcAssetReview>()
  const [reviewOperation,setReviewOperation]=useState<'clean'|'setup'|null>(null)
  const [saved,setSaved]=useState<PcAssetSaved>()
  const [recordId,setRecordId]=useState<number>()
  const [reading,setReading]=useState(false)
  const [action,setAction] = useState<PcRequest['action']>('setup')
  const [department,setDepartment] = useState<PcDepartment>('Manager')
  const [username,setUsername] = useState('')
  const [target,setTarget] = useState('')
  const [apps,setApps] = useState<PcRequest['apps']>([])
  const [state,setState] = useState<PcState>()
  const [error,setError] = useState('')
  const [pending,setPending] = useState(false)
  const close = useNavigation(s => s.closeModule)
  const back = useModuleBackLabel()
  const manage = useCanOperate('pc-setup')
  useEffect(() => {
    let active = true
    const poll = async () => { try { const next = await window.api.pcSetup.status(); if (active) setState(next) }
      catch (err) { if (active) setError(String(err)) } }
    void poll()
    const timer = setInterval(() => void poll(),1000)
    return () => { active = false; clearInterval(timer) }
  },[])
  const busy = pending || reading || !!state?.running
  async function inspect(operation:'clean'|'setup'|null) {
    setReading(true);setError('');setRecordId(undefined)
    try {setReviewOperation(operation);setReview(await window.api.pcSetup.inspectComputer())}
    catch(err){setError(err instanceof Error?err.message:String(err))}
    finally{setReading(false)}
  }
  async function start() {
    setPending(true); setError('')
    try { if(!recordId)throw new Error('Review and save this computer first.'); await window.api.pcSetup.start({action,department,target,apps,username,recordId}) }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setPending(false);setRecordId(undefined) }
  }
  return <PageFrame title="PC Setup" back={{label:back,onClick:close}} lede="Prepare a Windows computer for employee handover">
    <section className="pc-setup">
      <fieldset disabled={busy}>
      <div className="pc-setup__asset-review"><strong>IT Assets · This computer</strong>
        <p className="pc-setup__machine">Computer: <strong>{state?.machine || 'Reading computer…'}</strong> · Windows account: {state?.user || '—'}</p>
        <p>Read this computer, compare it with IT Assets, then save its details and the work reason before starting.</p>
        <button type="button" className="pc-setup__review" onClick={()=>void inspect(action)}>{reading?'Reading computer…':'Read computer & review asset'}</button>
        <button type="button" className="pc-setup__review" onClick={()=>void inspect(null)}>Update asset details only</button>
        {saved?<p role="status">{saved.asset.assetTag} · {saved.asset.name} · {recordId?'Review saved. Ready to start.':'Asset details saved.'}</p>:null}
      </div>
      <div className="pc-setup__tabs">
        <button type="button" aria-pressed={action==='clean'} onClick={()=>{setAction('clean');setRecordId(undefined)}}><HardDrive size={17}/>Clean up computer</button>
        <button type="button" aria-pressed={action==='setup'} onClick={()=>{setAction('setup');setRecordId(undefined)}}><MonitorCog size={17}/>Set up for an employee</button></div>
      {action==='setup' ? <>
        <p>Open TCF Connect from the receiving employee’s Windows account and connect to the server before starting setup.</p>
        <label>Department<select value={department} onChange={e=>setDepartment(e.target.value as PcDepartment)}>{pcDepartments.map(d=><option key={d}>{d}</option>)}</select></label>
        <div className="pc-setup__shares">{pcPlan(department).shares.map(s=><span key={s.letter}>{s.letter}: {s.folder}</span>)}</div>
        <label>TCF VPN username<input value={username} onChange={e=>setUsername(e.target.value)} autoComplete="off"/></label>
        <strong>Applications to install</strong><div className="pc-setup__choices">{(Object.keys(pcApplications) as PcRequest['apps']).map(id=><label key={id}><input type="checkbox" checked={apps.includes(id)} onChange={e=>setApps(e.target.checked ? [...apps,id] : apps.filter(i=>i!==id))}/>{pcApplications[id]}</label>)}</div>
        <p>Configures TCF5G Wi-Fi, SMB 1.0/CIFS, Thai and English input, Bangkok time, and TCF VPN.</p>
      </> : <>
        <p>Sign in with the local administrator account you want to keep. Sign out of all other Windows accounts before starting.</p>
        <p>Backs up the eM Client database from every profile to <code>{'\\\\tcf-nas\\IT\\11. Email backup'}</code> and verifies SHA-256 checksums before uninstalling applications.</p>
        <p>A Windows dialog lets you review profiles, applications, and internal-drive items before deletion. Selected files are permanently deleted. Applications locking those files may be force-closed.</p>
      </>}
      <label>Type the computer name {state?.machine} to continue<input value={target} onChange={e=>setTarget(e.target.value)} autoComplete="off"/></label>
      <button className="pc-setup__start" disabled={!manage || !recordId || !state || target!==state.machine || (action==='setup' && !username.trim())} onClick={()=>void start()}>{action==='setup' ? 'Start employee setup' : 'Review cleanup items'}</button></fieldset>
      {state?.message && <p role="status" className={state.success?'pc-setup__success':''}>{state.message}</p>}
      {error && <p role="alert">{error}</p>}
      {state?.canRestart && <dialog open className="pc-setup__done" aria-label="Installation successful">
        <strong>INSTALLATION SUCCESSFUL</strong><p>Save your open work, then restart this computer once to apply the Windows settings.</p>
        <button className="pc-setup__start" disabled={busy || !manage} onClick={()=>void window.api.pcSetup.restart().catch(err=>setError(String(err)))}>RESTART DEVICE 1 TIME</button>
      </dialog>}
      {review?<PcAssetDialog review={review} operation={reviewOperation} manage={manage} onClose={()=>setReview(undefined)} onSaved={result=>{setSaved(result);setRecordId(reviewOperation?result.recordId:undefined);setReview(undefined)}}/>:null}
    </section>
  </PageFrame>
}
