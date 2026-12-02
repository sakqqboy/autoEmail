import { IT_ATTRIBUTE_LABELS, IT_ASSET_STATUS, type ItAsset, type ItAssetAttributes } from '@shared/itAssets'
export function AssetHistoryChanges({before,after}:{before:Partial<ItAsset>|null;after:Partial<ItAsset>}) {
  const rows:[string,unknown,unknown][]=[['Asset tag',before?.assetTag,after.assetTag],['Asset name',before?.name,after.name],['Serial number',before?.serialNo,after.serialNo],['Status',before?.status?IT_ASSET_STATUS[before.status]:null,after.status?IT_ASSET_STATUS[after.status]:null],['Employee',before?.holder?.name,after.holder?.name],
    ...Object.entries(IT_ATTRIBUTE_LABELS).map(([key,label])=>[label,before?.attributes?.[key as keyof ItAssetAttributes],after.attributes?.[key as keyof ItAssetAttributes]] as [string,unknown,unknown])]
  const changes=rows.filter(([,old,next])=>String(old??'')!==String(next??''))
  return <details className="it-history-changes"><summary>Details before / after ({changes.length} changes)</summary>{changes.length?<table><thead><tr><th>Detail</th><th>Before</th><th>After</th></tr></thead><tbody>{changes.map(([label,old,next])=><tr key={label}><th>{label}</th><td>{String(old??'')||'Not recorded'}</td><td>{String(next??'')||'Not recorded'}</td></tr>)}</tbody></table>:<p>No asset details changed.</p>}</details>
}
