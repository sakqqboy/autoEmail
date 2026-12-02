export interface ItAssetCategory { id:number; name:string; kind:'COMPUTER'|'EQUIPMENT'; color:'blue'|'violet'|'teal'|'amber'|'rose'; sortOrder:number }
export interface ItAssetAttributes {
  brand:string;model:string;condition:'NEW'|'GOOD'|'FAIR'|'DAMAGED';purchaseDate:string;purchaseCost:number|null;
  supplier:string;invoice:string;warrantyUntil:string;location:string;cpu:string;ram:string;storage:string;os:string;
  hostname:string;ipAddress:string;macAddress:string;hardwareUuid:string;notes:string
}
export const EMPTY_IT_ATTRIBUTES:ItAssetAttributes={brand:'',model:'',condition:'GOOD',purchaseDate:'',purchaseCost:null,supplier:'',invoice:'',warrantyUntil:'',location:'',cpu:'',ram:'',storage:'',os:'',hostname:'',ipAddress:'',macAddress:'',hardwareUuid:'',notes:''}
export const IT_ATTRIBUTE_LABELS:Record<keyof ItAssetAttributes,string>={brand:'Brand',model:'Model',condition:'Condition',purchaseDate:'Purchase date',purchaseCost:'Purchase cost (THB)',supplier:'Supplier',invoice:'Invoice / reference',warrantyUntil:'Warranty until',location:'Physical location',cpu:'Processor',ram:'Memory / RAM',storage:'Storage',os:'Operating system',hostname:'Hostname',ipAddress:'IP address',macAddress:'MAC address',hardwareUuid:'Hardware UUID',notes:'Notes'}
export interface ItAsset {
  id:number;assetTag:string;serialNo:string;name:string;categoryId:number|null;status:'IN_STOCK'|'ISSUED'|'REPAIR'|'IN_TRANSIT'|'DISPOSED';
  warehouseId:number;warehouse:string;attributes:Partial<ItAssetAttributes>;rowVersion:number;repairCount:number;
  holder:{id:number;employeeId:number;name:string;code:string|null;department:string;since:string}|null
}
export interface ItAssetDetail extends ItAsset {
  maintenance?:{id:number;kind:'UPDATE'|'CLEANUP'|'REPAIR'|'TRANSFER';reason:string;note:string;date:string;operator:string;status:string;operation:string|null;employee:string|null;result:string;createdAt:string;before:Partial<ItAsset>|null;after:Partial<ItAsset>}[];
  assignments:{id:number;name:string;code:string|null;department:string;startDate:string;endDate:string|null;note:string;returnNote:string|null}[];
  repairs:{id:number;issue:string;vendor:string;reference:string;startDate:string;endDate:string|null;resolution:string|null;cost:number|null}[]
}
export interface ItAssetOptions {categories:ItAssetCategory[];employees:{id:number;name:string;code:string|null;department:string}[];warehouses:{id:number;name:string}[];canManage:boolean}
export interface ItAssetInput {assetTag:string;serialNo:string;name:string;categoryId:number;warehouseId:number;attributes:ItAssetAttributes;rowVersion?:number}
export type ItAssetAction='assign'|'return'|'repair'|'finish-repair'
export interface ItAssetActionInput {date:string;employeeId?:number;note?:string;vendor?:string;reference?:string;cost?:number}
export const IT_ASSET_STATUS:Record<ItAsset['status'],string>={IN_STOCK:'Available',ISSUED:'With employee',REPAIR:'In repair',IN_TRANSIT:'In transit',DISPOSED:'Retired'}
export const itAssetDate=(value:string|null|undefined):string=>value?value.slice(0,10).split('-').reverse().join('-'):'—'
