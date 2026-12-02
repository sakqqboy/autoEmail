const origin='https://tcgworkspace.com';
const id=value=>String(value??'').normalize('NFKC').trim();
const fields=['id','eid','name','nickname','email','phone','status','department','department_id','role','position','designation','entity_id','entityId','team_id','teamId','employment_status','employmentStatus','deviceUserId','device_user_id'];

// The index supplies candidate TCG IDs only. A fresh, exact device binding is
// required before a profile is returned; cached names are never imported.
export async function readMissingEmployees({ids,index,token,request=fetch,allowRosterDiscovery=false}){
 const requested=[...new Set(ids.map(id).filter(Boolean))].slice(0,500);
 if(!requested.length)return {rows:[],missingIndex:0,denied:0,read:0};
 const read=async path=>{
  const response=await request(new URL(path,origin),{headers:{Accept:'application/json',Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(response.status===401)throw new Error('TCG sign-in expired. Sign in to TCF Connect Local again.');
  if(response.status===403||response.status===404)return {row:null,denied:response.status===403};
  if(!response.ok)throw new Error('TCG employee read failed (HTTP '+response.status+').');
  return {row:await response.json(),denied:false};
 };
 const candidates=new Map(requested.map(device=>[device,new Set(Array.isArray(index[device])?index[device]:[])]));
 let missing=requested.filter(device=>!candidates.get(device).size);
 if(missing.length&&allowRosterDiscovery){
  const result=await read('/api/employees');
  const roster=Array.isArray(result.row)?result.row:result.row?.data;
  if(!Array.isArray(roster))throw new Error('TCG employee index is unavailable.');
  // Code resemblance selects a detail read only; it never assigns an identity.
  for(const device of missing)for(const row of roster){
   if([id(row.eid),id(row.deviceUserId??row.device_user_id),id(row.eid).match(/\d+$/)?.[0]].includes(device)&&typeof row.id==='string')candidates.get(device).add(row.id);
  }
 }
 const externalIds=[...new Set([...candidates.values()].flatMap(set=>[...set]))];
 const details=[];let cursor=0,denied=0;
 await Promise.all(Array.from({length:Math.min(4,externalIds.length)},async()=>{
  while(cursor<externalIds.length){
   const externalId=externalIds[cursor++];
   const result=await read('/api/items/employees/'+encodeURIComponent(externalId));
   if(result.denied)denied++;
   const row=result.row;
   if(!row||row.id!==externalId||typeof row.name!=='string'||typeof row.status!=='string')continue;
   const binding=id(row.deviceUserId??row.device_user_id)||id(row.eid);
   if(!requested.includes(binding)||!candidates.get(binding).has(externalId))continue;
   details.push(Object.fromEntries(fields.filter(key=>row[key]!==undefined).map(key=>[key,row[key]])));
  }
 }));
 return {rows:details,missingIndex:requested.filter(device=>!candidates.get(device).size).length,denied,read:externalIds.length};
}
