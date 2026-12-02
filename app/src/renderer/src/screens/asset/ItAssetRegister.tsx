import { AssetHistoryChanges } from '@renderer/components/AssetHistoryChanges'
import { ItAssetFields } from '@renderer/components/ItAssetFields'
import { BackButton } from '@renderer/components/BackButton'
import { pcReasons } from '@shared/pcSetup'
import { useCanOperate } from '@renderer/state/programAccess'
import { useCallback,useEffect,useRef,useState } from 'react'
import { ArrowDown,ArrowUp,ArrowUpRight,CalendarDays,Check,ChevronRight,CirclePlus,FolderCog,History,Laptop,Layers3,Monitor,Package,Search,ShieldCheck,SlidersHorizontal,UserRound,Wrench,X } from 'lucide-react'
import { EMPTY_IT_ATTRIBUTES,IT_ASSET_STATUS,itAssetDate,type ItAsset,type ItAssetDetail,type ItAssetOptions,type ItAssetCategory,type ItAssetInput,type ItAssetAction } from '@shared/itAssets'
import * as api from '@renderer/state/assetApi'
import itAssetCommandCore from '../../assets/portal/it-asset-command-core.png'
import './ItAssetRegister.css'

const today=():string=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok'}).format(new Date())
const money=(amount:number|null|undefined):string=>amount==null?'—':new Intl.NumberFormat('en-GB',{style:'currency',currency:'THB',maximumFractionDigits:2}).format(amount)
const actionNames:Record<ItAssetAction,string>={assign:'Assign to employee',return:'Receive back',repair:'Send for repair','finish-repair':'Complete repair'}
const emptyOptions:ItAssetOptions={categories:[],employees:[],warehouses:[],canManage:false}
const newCategory:Omit<ItAssetCategory,'id'>={name:'',kind:'EQUIPMENT',color:'violet',sortOrder:2}

export function ItAssetRegister():React.JSX.Element {
  const canOperate=useCanOperate('asset-it')
  const [rows,setRows]=useState<ItAsset[]>([]),[options,setOptions]=useState<ItAssetOptions>(emptyOptions)
  const [loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [search,setSearch]=useState(''),[category,setCategory]=useState<number|null>(null),[status,setStatus]=useState('ALL')
  const [modal,setModal]=useState<'detail'|'asset'|'categories'|'action'|null>(null),[detail,setDetail]=useState<ItAssetDetail|null>(null)
  const [tab,setTab]=useState('overview'),[busy,setBusy]=useState(false),[formError,setFormError]=useState('')
  const [form,setForm]=useState<ItAssetInput|null>(null),[action,setAction]=useState<ItAssetAction>('assign')
  const [actionForm,setActionForm]=useState({date:today(),employeeId:'',note:'',vendor:'',reference:'',cost:''})
  const [employeeSearch,setEmployeeSearch]=useState('')
  const [categoryForm,setCategoryForm]=useState(newCategory),[editingCategory,setEditingCategory]=useState<number|null>(null)
  const [deletingCategory,setDeletingCategory]=useState<number|null>(null)
  const dialog=useRef<HTMLDialogElement>(null)
  const load=useCallback(async()=>{
    const [assets,settings]=await Promise.all([api.itAssets(),api.itAssetOptions()])
    if(assets.ok&&settings.ok){setRows(assets.value);setOptions(settings.value);setError('')}
    else setError(!assets.ok?assets.error.message:!settings.ok?settings.error.message:'Unable to load assets.')
    setLoading(false)
  },[])
  useEffect(()=>{void load();const timer=window.setInterval(()=>void load(),10000);return()=>window.clearInterval(timer)},[load])
  useEffect(()=>{if(modal)dialog.current?.showModal();else dialog.current?.close()},[modal])
  const close=():void=>{if(!busy){setModal(null);setFormError('');setDeletingCategory(null)}}
  const categoryOf=(asset:ItAsset):ItAssetCategory|undefined=>options.categories.find(c=>c.id===asset.categoryId)
  const filtered=rows.filter(row=>(category===null||row.categoryId===category)&&(status==='ALL'||row.status===status)&&
    [row.name,row.assetTag,row.serialNo,row.attributes.brand,row.attributes.model,row.holder?.name,row.holder?.code].join(' ').toLowerCase().includes(search.toLowerCase().trim()))
  const available=rows.filter(r=>r.status==='IN_STOCK').length,assigned=rows.filter(r=>r.status==='ISSUED').length,repairing=rows.filter(r=>r.status==='REPAIR').length
  const totalCost=rows.reduce((sum,row)=>sum+(row.attributes.purchaseCost??0),0)
  const showDetail=async(id:number):Promise<void>=>{setError('');const result=await api.itAssetDetail(id);if(result.ok){setDetail(result.value);setTab('overview');setFormError('');setModal('detail')}else setError(result.error.message)}
  const edit=(asset?:ItAssetDetail):void=>{
    setDetail(asset??null);setFormError('')
    setForm(asset?{assetTag:asset.assetTag,serialNo:asset.serialNo,name:asset.name,categoryId:asset.categoryId??options.categories[0]?.id??0,warehouseId:asset.warehouseId,attributes:{...EMPTY_IT_ATTRIBUTES,...asset.attributes},rowVersion:asset.rowVersion}:
      {assetTag:'',serialNo:'',name:'',categoryId:category??options.categories[0]?.id??0,warehouseId:options.warehouses[0]?.id??0,attributes:{...EMPTY_IT_ATTRIBUTES}})
    setModal('asset')
  }
  const submitAsset=async(event:React.FormEvent):Promise<void>=>{
    event.preventDefault();if(!form||busy)return;setBusy(true);setFormError('')
    const result=await api.saveItAsset(detail?.id??null,form);setBusy(false)
    if(!result.ok){setFormError(result.error.message+(result.error.detail?` ${result.error.detail}`:''));return}
    setDetail(result.value);setTab('overview');setModal('detail');setNotice(detail?'Asset details updated.':'Asset registered and received into stock.');void load()
  }
  const startAction=(next:ItAssetAction):void=>{setAction(next);setActionForm({date:today(),employeeId:'',note:'',vendor:'',reference:'',cost:''});setEmployeeSearch('');setFormError('');setModal('action')}
  const submitAction=async(event:React.FormEvent):Promise<void>=>{
    event.preventDefault();if(!detail||busy)return;setBusy(true);setFormError('')
    const result=await api.itAssetAction(detail.id,action,{date:actionForm.date,note:actionForm.note,vendor:actionForm.vendor,reference:actionForm.reference,
      ...(action==='assign'?{employeeId:Number(actionForm.employeeId)}:{}),...(action==='finish-repair'?{cost:Number(actionForm.cost)}:{})})
    setBusy(false);if(!result.ok){setFormError(result.error.message);return}
    setDetail(result.value);setTab(action.includes('repair')?'repairs':'people');setModal('detail');setNotice(`${actionNames[action]} completed. Stock and history updated.`);void load()
  }
  const saveCategory=async(event:React.FormEvent):Promise<void>=>{
    event.preventDefault();setBusy(true);setFormError('');const r=await api.saveItAssetCategory(editingCategory,categoryForm);setBusy(false)
    if(!r.ok){setFormError(r.error.message);return}setCategoryForm({...newCategory,sortOrder:options.categories.length+1});setEditingCategory(null);void load()
  }
  const removeCategory=async(id:number):Promise<void>=>{setBusy(true);const r=await api.deleteItAssetCategory(id);setBusy(false);if(!r.ok){setFormError(r.error.message);return}setDeletingCategory(null);if(category===id)setCategory(null);void load()}
  const reorder=async(index:number,direction:number):Promise<void>=>{
    const reordered=[...options.categories],target=index+direction;if(!reordered[target])return
    ;[reordered[index],reordered[target]]=[reordered[target]!,reordered[index]!];setBusy(true);setFormError('')
    for(const [position,row] of reordered.entries()){const {id,...body}=row;const r=await api.saveItAssetCategory(id,{...body,sortOrder:position});if(!r.ok){setFormError(r.error.message);break}}
    setBusy(false);void load()
  }
  const detailCategory=detail?categoryOf(detail):undefined
  return <section className="it-register" aria-label="IT asset register">
    <div className="it-register__hero"><div className="it-hero-content"><span className="it-eyebrow">TECHNOLOGY / ASSET MANAGEMENT</span><h2>Your technology, <em>in order.</em></h2><p>Find a device, see who has it, and follow every handover in one place.</p>
      <div className="it-hero-meta"><span><i/>Shared inventory</span><span><Layers3 size={16}/>{rows.length} tracked assets</span><span><CalendarDays size={16}/>{itAssetDate(today())}</span></div>
      {options.canManage&&canOperate?<button className="it-button it-hero-action" onClick={()=>edit()} disabled={!options.categories.length||!options.warehouses.length}><CirclePlus size={18}/>Register a new asset<ArrowUpRight size={16}/></button>:null}</div>
      <div className="it-register__hero-art" aria-hidden="true"><img src={itAssetCommandCore} alt="" decoding="async"/></div>
    </div>
    <div className="it-metrics">
      {[{label:'Total assets',value:rows.length,tone:'blue',hint:`${money(totalCost)} recorded purchase value`,filter:'ALL'},
        {label:'Ready to assign',value:available,tone:'teal',hint:'Available in IT stock',filter:'IN_STOCK'},
        {label:'With employees',value:assigned,tone:'violet',hint:'Devices currently in use',filter:'ISSUED'},
        {label:'In repair',value:repairing,tone:'amber',hint:'Being serviced or repaired',filter:'REPAIR'}].map(metric=><button key={metric.label} className={`it-metric tone-${metric.tone}`} onClick={()=>setStatus(metric.filter)} aria-pressed={status===metric.filter}>
          <div><span>{metric.label}</span></div><strong>{metric.value}</strong><small>{metric.hint}</small></button>)}
    </div>
    {error?<p className="it-feedback is-error" role="alert">{error}<button onClick={()=>void load()}>Try again</button></p>:null}
    {notice?<p className="it-feedback" role="status"><Check size={16}/>{notice}<button onClick={()=>setNotice('')} aria-label="Dismiss asset update"><X size={15}/></button></p>:null}
    <div className="it-section-head"><div><span className="it-eyebrow">A PLACE FOR EVERYTHING</span><h3>Asset categories</h3></div>{options.canManage&&canOperate?<button className="it-button is-quiet" onClick={()=>{setModal('categories');setFormError('');setCategoryForm({...newCategory,sortOrder:options.categories.length});setEditingCategory(null)}}><FolderCog size={17}/>Manage categories</button>:null}</div>
    <div className="it-categories"><button className={`it-category it-category--all${category===null?' is-selected':''}`} aria-pressed={category===null} onClick={()=>setCategory(null)}><Package size={23}/><span><strong>All assets</strong><small>The complete collection</small></span><b>{rows.length}</b></button>
      {options.categories.map(cat=><button key={cat.id} className={`it-category tone-${cat.color}${category===cat.id?' is-selected':''}`} aria-pressed={category===cat.id} onClick={()=>setCategory(cat.id)}>
        <span className="it-category-icon">{cat.kind==='COMPUTER'?<Laptop size={25}/>:<Monitor size={25}/>}</span><span><strong>{cat.name}</strong><small>{cat.kind==='COMPUTER'?'Laptops & desktop computers':'Devices & accessories'}</small></span><b>{rows.filter(r=>r.categoryId===cat.id).length}</b></button>)}
    </div>
    <div className="it-collection"><div className="it-section-head"><div><span className="it-eyebrow">YOUR INVENTORY</span><h3>{options.categories.find(c=>c.id===category)?.name??'All assets'} <span className="it-count">{filtered.length}</span></h3></div>{options.canManage&&canOperate?<button className="it-button is-primary" onClick={()=>edit()} disabled={!options.categories.length||!options.warehouses.length}><CirclePlus size={18}/>Add asset</button>:null}</div>
      <div className="it-toolbar"><label className="it-search"><Search size={18}/><input placeholder="Search name, asset tag, serial number or employee…" aria-label="Search IT assets" value={search} onChange={e=>setSearch(e.target.value)}/>{search?<button aria-label="Clear asset search" onClick={()=>setSearch('')}><X size={16}/></button>:null}</label>
        <label className="it-status-filter"><SlidersHorizontal size={16}/><select aria-label="Filter asset status" value={status} onChange={e=>setStatus(e.target.value)}><option value="ALL">All statuses</option>{Object.entries(IT_ASSET_STATUS).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        {search||category!==null||status!=='ALL'?<button className="it-button it-clear-filters" onClick={()=>{setSearch('');setCategory(null);setStatus('ALL')}}>Clear filters</button>:null}</div>
      <div className="it-table-head"><span>ASSET / IDENTIFICATION</span><span>STATUS</span><span>CURRENT HOLDER</span><span>LOCATION / WARRANTY</span><span/></div>
      <div className="it-asset-list">{filtered.map(row=><button key={row.id} className="it-asset-row" onClick={()=>void showDetail(row.id)}>
        <span className="it-device"><span className={`it-device-icon tone-${categoryOf(row)?.color??'blue'}`}>{categoryOf(row)?.kind==='EQUIPMENT'?<Monitor size={24}/>:<Laptop size={24}/>}</span><span><strong>{row.name}</strong><small>{row.assetTag}<i/> {row.attributes.brand} {row.attributes.model}</small><small className="it-serial">S/N {row.serialNo||'Not recorded'}</small></span></span>
        <span><span className={`it-status is-${row.status.toLowerCase()}`}>{IT_ASSET_STATUS[row.status]}</span>{row.repairCount>0?<small className="it-subline">{row.repairCount} repair record{row.repairCount===1?'':'s'}</small>:null}</span>
        <span className="it-holder">{row.holder?<><span className="it-person-avatar">{row.holder.name.split(' ').map(s=>s[0]).slice(0,2).join('')}</span><span><strong>{row.holder.name}</strong><small>Since {itAssetDate(row.holder.since)}</small></span></>:<span><strong>{row.status==='IN_STOCK'?'Ready for a new owner':row.status==='REPAIR'?'With repair provider':'No employee recorded'}</strong><small>{row.status==='IN_STOCK'?'Available from IT':'View asset history'}</small></span>}</span>
        <span className="it-location"><strong>{row.attributes.location||row.warehouse}</strong><small>{row.attributes.warrantyUntil?`Warranty ${itAssetDate(row.attributes.warrantyUntil)}`:'No warranty date'}</small></span><ChevronRight size={18}/>
      </button>)}</div>
      {!filtered.length?<div className="it-empty"><Package size={40} strokeWidth={1.1}/><h4>{loading?'Loading your assets…':rows.length?'No matching assets':'Build your IT collection'}</h4><p>{rows.length?'Try another search, category or status.':'Add your first computer or IT device. Its ownership and repair history will live here.'}</p>{!loading&&!rows.length&&options.canManage&&canOperate?<button className="it-button is-primary" onClick={()=>edit()} disabled={!options.categories.length||!options.warehouses.length}><CirclePlus size={17}/>Register the first asset</button>:null}</div>:null}
      <footer className="it-collection-footer"><span>{filtered.length} of {rows.length} assets</span><span><ShieldCheck size={14}/>Stock movements and history kept together</span></footer>
    </div>
    <dialog ref={dialog} className={`it-asset-dialog${modal==='detail'?' is-detail':''}`} onCancel={event=>{event.preventDefault();close()}}>
      <header className="it-dialog-head">{modal==='action'?<BackButton priority={20} label="asset details" disabled={busy} onClick={()=>setModal('detail')}/>:null}<div><span className="it-eyebrow">IT ASSET</span><h2>{modal==='detail'?detail?.name:modal==='asset'?(detail?'Edit asset':'Register an asset'):modal==='categories'?'Organise your categories':actionNames[action]}</h2></div><button aria-label="Close asset dialog" disabled={busy} onClick={close}><X size={22}/></button></header>
      {formError?<p className="it-feedback is-error" role="alert">{formError}</p>:null}
      {modal==='detail'&&detail?<>
        <div className="it-detail-banner"><span className={`it-device-icon tone-${detailCategory?.color??'blue'}`}><Laptop size={35}/></span><div><strong>{detail.assetTag}</strong><span>{detailCategory?.name??'Uncategorised'} · S/N {detail.serialNo||'Not recorded'}</span></div><span className={`it-status is-${detail.status.toLowerCase()}`}>{IT_ASSET_STATUS[detail.status]}</span>{options.canManage&&canOperate?<button className="it-button is-quiet" onClick={()=>edit(detail)}>Edit details</button>:null}</div>
        <div className="it-detail-owner"><UserRound size={22}/><div><small>CURRENT HOLDER</small><strong>{detail.holder?.name??(detail.status==='IN_STOCK'?'Available at IT':detail.status==='REPAIR'?'With repair provider':'No employee recorded')}</strong><span>{detail.holder?`${detail.holder.department} · ${detail.holder.code??''} · Since ${itAssetDate(detail.holder.since)}`:detail.attributes.location||detail.warehouse}</span></div>
          {options.canManage&&canOperate?<div className="it-detail-actions">{detail.status==='IN_STOCK'?<><button className="it-button is-primary" onClick={()=>startAction('assign')}><ArrowUpRight size={16}/>Assign</button><button className="it-button" onClick={()=>startAction('repair')}><Wrench size={16}/>Repair</button></>:detail.status==='ISSUED'&&detail.holder?<button className="it-button is-primary" onClick={()=>startAction('return')}>Receive back</button>:detail.status==='REPAIR'&&detail.repairs.some(r=>!r.endDate)?<button className="it-button is-primary" onClick={()=>startAction('finish-repair')}>Complete repair</button>:null}</div>:null}
        </div>
        <nav className="it-detail-tabs" aria-label="Asset details">{[['overview','Overview'],['people',`Ownership history (${detail.assignments.length})`],['repairs',`Repairs (${detail.repairs.length})`],['maintenance',`PC Setup history (${detail.maintenance?.length??0})`]].map(([key,label])=><button key={key} aria-selected={tab===key} onClick={()=>setTab(key!)}>{label}</button>)}</nav>
        {tab==='overview'?<div className="it-detail-grid"><DetailGroup title="Identity & stock" entries={[
          ['Category',detailCategory?.name],['Brand / model',[detail.attributes.brand,detail.attributes.model].filter(Boolean).join(' ')],['Serial number',detail.serialNo],['Condition',detail.attributes.condition],['Owning store',detail.warehouse],['Physical location',detail.attributes.location]]}/>
          <DetailGroup title="Purchase & warranty" entries={[[ 'Purchase date',itAssetDate(detail.attributes.purchaseDate)],['Purchase cost',money(detail.attributes.purchaseCost)],['Supplier',detail.attributes.supplier],['Invoice / reference',detail.attributes.invoice],['Warranty until',itAssetDate(detail.attributes.warrantyUntil)]]}/>
          <DetailGroup title="Device specifications" entries={[[ 'Processor',detail.attributes.cpu],['Memory (RAM)',detail.attributes.ram],['Storage',detail.attributes.storage],['Operating system',detail.attributes.os],['Hardware UUID',detail.attributes.hardwareUuid],['Hostname',detail.attributes.hostname],['IP / MAC address',[detail.attributes.ipAddress,detail.attributes.macAddress].filter(Boolean).join(' / ')]]}/>
          <div className="it-detail-group"><h3>Notes</h3><p>{detail.attributes.notes||'No additional notes.'}</p><small>One asset tag identifies one physical device throughout its lifecycle.</small></div></div>:null}
        {tab==='maintenance'?<div className="it-timeline">{detail.maintenance?.length?detail.maintenance.map(record=><article key={record.id}><span className="it-timeline-icon"><History size={20}/></span><div><small>{itAssetDate(record.date)} · {record.operator}</small><h3>{{UPDATE:'Details updated',CLEANUP:'Cleanup',REPAIR:'Repair',TRANSFER:'Employee transfer'}[record.kind]} · {pcReasons[record.reason as keyof typeof pcReasons]??record.reason}</h3><p>{record.status==='PREPARED'?'Prepared — Windows operation has not started':record.status==='RUNNING'?'Started — completion not yet confirmed':record.status==='RECORDED'?'Recorded':record.status==='SUCCEEDED'?'Windows operation completed':'Windows operation failed'}{record.operation?` · ${record.operation}`:''}</p>{record.note?<p>{record.note}</p>:null}{record.employee?<p>Employee: {record.employee}</p>:null}{record.result?<p>{record.result}</p>:null}<AssetHistoryChanges before={record.before} after={record.after}/></div></article>):<div className="it-empty"><History size={32}/><h4>No PC Setup history yet</h4></div>}</div>:null}
        {tab==='people'?<div className="it-timeline">{detail.assignments.length?detail.assignments.map(record=><article key={record.id}><span className="it-timeline-icon"><UserRound size={20}/></span><div><small>{itAssetDate(record.startDate)} <span>→</span> {record.endDate?itAssetDate(record.endDate):'Present'}</small><h3>{record.name} {!record.endDate?<span className="it-status is-issued">Current</span>:null}</h3><p>{record.code} · {record.department}</p>{record.note?<p>Handover: {record.note}</p>:null}{record.returnNote?<p>Return: {record.returnNote}</p>:null}</div></article>):<div className="it-empty"><History size={32}/><h4>No recorded handovers yet</h4><p>Assign this device to start its ownership timeline. Earlier use is not inferred.</p></div>}</div>:null}
        {tab==='repairs'?<div className="it-timeline">{detail.repairs.length?detail.repairs.map(record=><article key={record.id}><span className="it-timeline-icon is-repair"><Wrench size={20}/></span><div><small>{itAssetDate(record.startDate)} <span>→</span> {record.endDate?itAssetDate(record.endDate):'In progress'}</small><h3>{record.issue}</h3><p>{record.vendor} {record.reference?`· ${record.reference}`:''}</p>{record.resolution?<p>{record.resolution}</p>:null}<strong>{record.cost===null?'Cost pending':money(record.cost)}</strong></div></article>):<div className="it-empty"><ShieldCheck size={34}/><h4>No repairs recorded</h4><p>Service dates, problems, providers and costs will appear here.</p></div>}</div>:null}
      </>:null}
      {modal==='asset'&&form?<form className="it-form" onSubmit={e=>void submitAsset(e)}><ItAssetFields form={form} onChange={setForm} options={options} editing={Boolean(detail)} disabled={busy}/>
        <footer className="it-form-footer"><span>{detail?'Updates keep all existing history.':'Registers one device and receives 1 piece into stock today.'}</span><button type="button" className="it-button" onClick={close} disabled={busy}>Cancel</button><button className="it-button is-primary" disabled={busy}>{busy?'Saving…':detail?'Save changes':'Register asset'}</button></footer></form>:null}
      {modal==='action'&&detail?<form className="it-form" onSubmit={e=>void submitAction(e)}><p className="it-action-summary"><Laptop size={22}/><span><strong>{detail.name}</strong><small>{detail.assetTag} · {action==='assign'?'Stock will decrease by 1.':action==='return'||action==='finish-repair'?'Stock will increase by 1.':'The device will be unavailable until repair is completed.'}</small></span></p><fieldset disabled={busy}><div className="it-form-grid">
        <label>Date *<input type="date" required max={today()} value={actionForm.date} onChange={e=>setActionForm({...actionForm,date:e.target.value})}/></label>
        {action==='assign'?<><label>Find employee<input placeholder="Search name, code or department" value={employeeSearch} onChange={e=>setEmployeeSearch(e.target.value)}/></label><label className="it-full">Employee *<select required value={actionForm.employeeId} onChange={e=>setActionForm({...actionForm,employeeId:e.target.value})}><option value="">Choose an employee</option>{options.employees.filter(p=>[p.name,p.code,p.department].join(' ').toLowerCase().includes(employeeSearch.toLowerCase())).map(p=><option key={p.id} value={p.id}>{p.name} · {p.code} · {p.department}</option>)}</select></label></>:null}
        {action==='repair'?<><label>Repair provider *<input required maxLength={160} value={actionForm.vendor} onChange={e=>setActionForm({...actionForm,vendor:e.target.value})}/></label><label>Service / ticket reference<input maxLength={160} value={actionForm.reference} onChange={e=>setActionForm({...actionForm,reference:e.target.value})}/></label></>:null}
        {action==='finish-repair'?<label>Repair cost (THB) *<input required type="number" min="0" max="999999999" step="0.01" value={actionForm.cost} onChange={e=>setActionForm({...actionForm,cost:e.target.value})}/><small>Enter 0 for a free or warranty repair.</small></label>:null}
        <label className="it-full">{action==='repair'?'Problem / symptoms *':action==='finish-repair'?'Repair outcome *':'Handover / return notes'}<textarea rows={4} maxLength={2000} required={action.includes('repair')} value={actionForm.note} onChange={e=>setActionForm({...actionForm,note:e.target.value})}/></label>
      </div></fieldset><footer className="it-form-footer"><span>This action adds to the asset history.</span><button className="it-button is-primary" disabled={busy}>{busy?'Saving…':actionNames[action]}</button></footer></form>:null}
      {modal==='categories'?<div className="it-category-manager"><p>Arrange your collection. Move assets to another category before removing a category.</p><div className="it-managed-categories">{options.categories.map((cat,index)=><div className={`it-managed-category tone-${cat.color}`} key={cat.id}><span className="it-category-icon">{cat.kind==='COMPUTER'?<Laptop size={20}/>:<Monitor size={20}/>}</span><span><strong>{cat.name}</strong><small>{cat.kind==='COMPUTER'?'Computer specifications enabled':'Equipment'} · {rows.filter(r=>r.categoryId===cat.id).length} assets</small></span>
        <button disabled={busy||index===0} onClick={()=>void reorder(index,-1)} aria-label={`Move ${cat.name} up`}><ArrowUp size={16}/></button><button disabled={busy||index===options.categories.length-1} onClick={()=>void reorder(index,1)} aria-label={`Move ${cat.name} down`}><ArrowDown size={16}/></button><button disabled={busy} onClick={()=>{const {id,...rest}=cat;setCategoryForm(rest);setEditingCategory(id);setDeletingCategory(null)}}>Edit</button><button disabled={busy} onClick={()=>setDeletingCategory(cat.id)}>Delete</button>
        {deletingCategory===cat.id?<div className="it-category-confirm">Delete “{cat.name}”?<button className="it-button" disabled={busy} onClick={()=>setDeletingCategory(null)}>Cancel</button><button className="it-button is-danger" disabled={busy} onClick={()=>void removeCategory(cat.id)}>Confirm delete</button></div>:null}</div>)}</div>
        <form className="it-form" onSubmit={e=>void saveCategory(e)}><h3>{editingCategory?'Edit category':'Add a category'}</h3><fieldset disabled={busy}><div className="it-form-grid"><label>Name *<input required maxLength={80} value={categoryForm.name} onChange={e=>setCategoryForm({...categoryForm,name:e.target.value})}/></label><label>Type<select value={categoryForm.kind} onChange={e=>setCategoryForm({...categoryForm,kind:e.target.value as ItAssetCategory['kind']})}><option value="COMPUTER">Computers</option><option value="EQUIPMENT">IT equipment</option></select></label><label>Accent colour<select value={categoryForm.color} onChange={e=>setCategoryForm({...categoryForm,color:e.target.value as ItAssetCategory['color']})}>{['blue','violet','teal','amber','rose'].map(color=><option key={color}>{color}</option>)}</select></label></div></fieldset><footer className="it-form-footer">{editingCategory?<button type="button" className="it-button" disabled={busy} onClick={()=>{setEditingCategory(null);setCategoryForm({...newCategory,sortOrder:options.categories.length})}}>Cancel edit</button>:null}<button className="it-button is-primary" disabled={busy}>{busy?'Saving…':editingCategory?'Save category':'Add category'}</button></footer></form></div>:null}
    </dialog>
  </section>
}

function DetailGroup({title,entries}:{title:string;entries:[string,string|null|undefined][]}):React.JSX.Element{return <div className="it-detail-group"><h3>{title}</h3><dl>{entries.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value||'—'}</dd></div>)}</dl></div>}
