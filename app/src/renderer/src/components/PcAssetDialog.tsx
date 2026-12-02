import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { IT_ATTRIBUTE_LABELS, type ItAssetAttributes, type ItAssetInput } from '@shared/itAssets'
import { proposedPcAttributes } from '@shared/pcInventory'
import { pcReasons, type PcAssetReview, type PcAssetSave, type PcAssetSaved } from '@shared/pcSetup'
import { ItAssetFields } from './ItAssetFields'
import '../screens/asset/ItAssetRegister.css'
import './PcAssetDialog.css'

const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok'}).format(new Date())
export function PcAssetDialog({review,operation,manage,onClose,onSaved}:{review:PcAssetReview;operation:'clean'|'setup'|null;manage:boolean;onClose:()=>void;onSaved:(result:PcAssetSaved)=>void}) {
  const ref=useRef<HTMLDialogElement>(null)
  const strong=review.candidates.filter(c=>c.strong)
  const [selected,setSelected]=useState<number|null|undefined>(strong.length===1?strong[0]!.asset.id:review.candidates.length?undefined:null)
  const [form,setForm]=useState<ItAssetInput|null>(null)
  const [kind,setKind]=useState<PcAssetSave['kind']>(operation==='clean'?'CLEANUP':'UPDATE')
  const [reason,setReason]=useState<PcAssetSave['reason']|''>('')
  const [note,setNote]=useState(''),[employeeId,setEmployeeId]=useState(''),[employeeSearch,setEmployeeSearch]=useState('')
  const [vendor,setVendor]=useState(''),[reference,setReference]=useState('')
  const [date,setDate]=useState(today()),[confirmed,setConfirmed]=useState(false)
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const [assetSearch,setAssetSearch]=useState('')
  const selectedAsset=review.computers.find(c=>c.id===selected)??review.candidates.find(c=>c.asset.id===selected)?.asset
  useEffect(()=>{ref.current?.showModal();return()=>ref.current?.close()},[])
  useEffect(()=>{
    if(selected===undefined){setForm(null);return}
    const old=review.computers.find(c=>c.id===selected)??review.candidates.find(c=>c.asset.id===selected)?.asset
    setForm({assetTag:old?.assetTag??'',serialNo:review.inventory.serialNo||old?.serialNo||'',name:old?.name||review.inventory.machine,
      categoryId:old?.categoryId??review.options.categories[0]?.id??0,warehouseId:old?.warehouseId??review.options.warehouses[0]?.id??0,
      attributes:proposedPcAttributes(review.inventory,old?.attributes),...(old?{rowVersion:old.rowVersion}:{})})
    setConfirmed(false)
  },[selected,review])
  async function save(event:React.FormEvent){
    event.preventDefault();if(!form||selected===undefined||!reason||!confirmed||busy)return
    setBusy(true);setError('')
    try {onSaved(await window.api.pcSetup.saveComputer({assetId:selected,asset:form,kind,reason,note,date,vendor,reference,operation,...(employeeId?{employeeId:Number(employeeId)}:{})}))}
    catch(err){setError(err instanceof Error?err.message:String(err))}
    finally{setBusy(false)}
  }
  const changes=form?Object.entries(form.attributes).filter(([key,value])=>String(value??'')!==String(selectedAsset?.attributes[key as keyof typeof form.attributes]??'')):[]
  return <dialog ref={ref} className="it-asset-dialog pc-asset-dialog" aria-labelledby="pc-asset-title" onCancel={e=>{e.preventDefault();if(!busy)onClose()}}>
    <header className="it-dialog-head"><div><span className="it-eyebrow">PC SETUP / IT ASSETS</span><h2 id="pc-asset-title">{selectedAsset?'Update this computer':'Register or match this computer'}</h2><p>{review.inventory.machine} · Read {new Date(review.inventory.scannedAt).toLocaleString()}</p></div><button aria-label="Close computer review" disabled={busy} onClick={onClose}><X size={22}/></button></header>
    {review.inventory.warnings.map(w=><p className="pc-asset-warning" key={w}>{w}</p>)}
    {strong.length>1?<p role="alert">Hardware identifiers match different records. Resolve the conflict in IT Assets before saving.</p>:null}
    {review.candidates.length?<fieldset className="pc-asset-matches" disabled={busy}><legend>Matching asset records</legend>{review.candidates.map(c=><label key={c.asset.id}><input type="radio" name="computer-match" checked={selected===c.asset.id} disabled={strong.length===1&&!c.strong} onChange={()=>setSelected(c.asset.id)}/><span><strong>{c.asset.assetTag} · {c.asset.name}</strong><small>Matches {c.matchedBy.join(', ')}{c.strong?'':' · Confirm against the physical asset'} · {c.asset.holder?.name??'No employee assigned'}</small></span></label>)}
      {!strong.length?<label><input type="radio" name="computer-match" checked={selected===null} onChange={()=>setSelected(null)}/>This is a different computer — register a new asset</label>:null}</fieldset>:<p className="pc-asset-warning">No matching asset was found. Complete the details below to register this computer.</p>}
    {!strong.length?<div className="pc-asset-manual"><label>Find an existing computer<input value={assetSearch} onChange={e=>setAssetSearch(e.target.value)} placeholder="Asset tag, name or serial number"/></label><label>Confirm an existing record or register a new one<select value={selected??''} disabled={busy} onChange={e=>setSelected(e.target.value?Number(e.target.value):null)}><option value="">Register a new computer</option>{review.computers.filter(c=>c.id===selected||[c.assetTag,c.name,c.serialNo].join(' ').toLowerCase().includes(assetSearch.toLowerCase())).map(c=><option key={c.id} value={c.id}>{c.assetTag} · {c.name} · {c.serialNo||'No serial number'}</option>)}</select></label></div>:null}
    {form?<form className="it-form" onSubmit={e=>void save(e)}>
      <p>Detected specifications are filled in. Existing purchase and ownership data are retained. Complete the remaining fields from your records; Windows cannot determine purchase, warranty, physical condition or location.</p>
      {selectedAsset?<details className="pc-asset-comparison" open><summary>Compare saved details with this review ({changes.length} attribute changes)</summary><table><thead><tr><th>Attribute</th><th>Saved</th><th>Proposed</th></tr></thead><tbody>
        {selectedAsset.serialNo!==form.serialNo?<tr><th>Serial number</th><td>{selectedAsset.serialNo||'Not recorded'}</td><td>{form.serialNo||'Not available'}</td></tr>:null}
        {changes.map(([key,value])=><tr key={key}><th>{IT_ATTRIBUTE_LABELS[key as keyof ItAssetAttributes]}</th><td>{String(selectedAsset.attributes[key as keyof typeof form.attributes]??'')||'Not recorded'}</td><td>{String(value??'')||'Not available'}</td></tr>)}</tbody></table></details>:null}
      <ItAssetFields form={form} onChange={v=>{setForm(v);setConfirmed(false)}} options={review.options} editing={!!selectedAsset} disabled={busy||!manage}/>
      <fieldset disabled={busy||!manage}><legend>04 / Work reason & history</legend><div className="it-form-grid">
        <label>Work type<select value={kind} onChange={e=>{setKind(e.target.value as PcAssetSave['kind']);setReason('');setConfirmed(false)}}>
          {operation!=='clean'?<option value="UPDATE">Record / update details</option>:null}<option value="CLEANUP">Cleanup preparation</option><option value="REPAIR">Send for repair</option><option value="TRANSFER">Transfer to an employee</option></select></label>
        <label>Reason *<select required value={reason} onChange={e=>setReason(e.target.value as PcAssetSave['reason'])}><option value="">Choose a reason</option>{Object.entries(pcReasons).filter(([key])=>kind!=='CLEANUP'||!['NEW_DEVICE','INVENTORY'].includes(key)).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <label>Date *<input required type="date" max={today()} value={date} onChange={e=>setDate(e.target.value)}/></label>
        {kind==='TRANSFER'?<><label>Find employee<input value={employeeSearch} onChange={e=>setEmployeeSearch(e.target.value)} placeholder="Name, code or department"/></label><label className="it-full">Receiving employee *<select required value={employeeId} onChange={e=>setEmployeeId(e.target.value)}><option value="">Choose an employee</option>{review.options.employees.filter(p=>[p.name,p.code,p.department].join(' ').toLowerCase().includes(employeeSearch.toLowerCase())).map(p=><option key={p.id} value={p.id}>{p.name} · {p.code} · {p.department}</option>)}</select><small>Saving returns the computer from its current holder and assigns it to this employee, with both movements in history.</small></label></>:null}
        {kind==='REPAIR'?<><label>Repair provider *<input required maxLength={160} value={vendor} onChange={e=>setVendor(e.target.value)}/></label><label>Service / ticket reference<input maxLength={160} value={reference} onChange={e=>setReference(e.target.value)}/></label><p>Saving receives the computer back if needed and marks it In repair. Complete the repair from IT Assets.</p></>:null}
        <label className="it-full">Reason details / symptoms{kind==='REPAIR'||reason==='OTHER'?' *':''}<textarea rows={3} maxLength={2000} required={kind==='REPAIR'||reason==='OTHER'} value={note} onChange={e=>setNote(e.target.value)}/></label>
      </div><label className="pc-asset-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I checked the physical computer, all asset fields and the selected work reason.</label></fieldset>
      {error?<p role="alert" className="it-feedback is-error">{error}</p>:null}
      <footer className="it-form-footer"><span>{operation?'Save the review first. Start the Windows operation separately.':'This saves the asset and its work history.'}</span><button type="button" className="it-button" disabled={busy} onClick={onClose}>Cancel</button><button className="it-button is-primary" disabled={busy||!manage||!confirmed||strong.length>1}>{busy?'Saving…':selectedAsset?'Save details & history':'Register computer & history'}</button></footer>
    </form>:null}
  </dialog>
}
