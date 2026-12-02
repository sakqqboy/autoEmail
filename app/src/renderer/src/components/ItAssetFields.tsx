import type { ItAssetInput, ItAssetAttributes, ItAssetOptions } from '@shared/itAssets'

/** The full register schema, shared by IT Assets and the PC Setup review. */
export function ItAssetFields({form,onChange,options,editing=false,disabled=false}:{form:ItAssetInput;onChange:(value:ItAssetInput)=>void;options:ItAssetOptions;editing?:boolean;disabled?:boolean}) {
  const attr=(key:keyof ItAssetAttributes,value:string|number|null)=>onChange({...form,attributes:{...form.attributes,[key]:value}})
  const field=(label:string,key:keyof ItAssetAttributes,type='text')=><label key={key}>{label}<input type={type} maxLength={160} value={String(form.attributes[key]??'')} onChange={e=>attr(key,e.target.value)}/></label>
  return <>
    <fieldset disabled={disabled}><legend>01 / Asset identity</legend><div className="it-form-grid">
      <label>Asset name *<input required maxLength={160} value={form.name} onChange={e=>onChange({...form,name:e.target.value})}/></label>
      <label>Category *<select required value={form.categoryId||''} onChange={e=>onChange({...form,categoryId:Number(e.target.value)})}><option value="" disabled>Select category</option>{options.categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Asset tag *<input required disabled={editing} maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{1,39}" value={form.assetTag} onChange={e=>onChange({...form,assetTag:e.target.value.toUpperCase()})}/><small>Unique and permanent after registration.</small></label>
      <label>Serial number<input maxLength={100} value={form.serialNo} onChange={e=>onChange({...form,serialNo:e.target.value})}/></label>
      {field('Brand','brand')}{field('Model','model')}
      <label>Condition<select value={form.attributes.condition} onChange={e=>attr('condition',e.target.value)}>{['NEW','GOOD','FAIR','DAMAGED'].map(v=><option key={v}>{v}</option>)}</select></label>
      <label>Owning IT store *<select required disabled={editing} value={form.warehouseId||''} onChange={e=>onChange({...form,warehouseId:Number(e.target.value)})}><option value="" disabled>Select store</option>{options.warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
      {field('Physical location','location')}
    </div></fieldset>
    <fieldset disabled={disabled}><legend>02 / Purchase & warranty</legend><div className="it-form-grid">
      {field('Purchase date','purchaseDate','date')}<label>Purchase cost (THB)<input type="number" min="0" max="999999999" step="0.01" value={form.attributes.purchaseCost??''} onChange={e=>attr('purchaseCost',e.target.value===''?null:Number(e.target.value))}/></label>
      {field('Supplier','supplier')}{field('Invoice / reference','invoice')}{field('Warranty until','warrantyUntil','date')}
    </div></fieldset>
    {options.categories.find(c=>c.id===form.categoryId)?.kind==='COMPUTER'?<fieldset disabled={disabled}><legend>03 / Computer specifications</legend><div className="it-form-grid">
      {field('Processor','cpu')}{field('Memory / RAM','ram')}{field('Storage / SSD','storage')}{field('Operating system','os')}{field('Hostname','hostname')}{field('IP address','ipAddress')}{field('MAC address','macAddress')}{field('Hardware UUID','hardwareUuid')}
    </div></fieldset>:null}
    <label>Notes<textarea disabled={disabled} maxLength={2000} rows={3} value={form.attributes.notes} onChange={e=>attr('notes',e.target.value)}/></label>
  </>
}
