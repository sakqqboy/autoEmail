import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
const number=ip=>ip.split('.').reduce((a,v)=>(a*256+Number(v))>>>0,0);
const contains=(cidr,ip)=>{const [prefix,bits]=cidr.split('/'),mask=Number(bits)?(0xffffffff<<(32-Number(bits)))>>>0:0;return (number(prefix)&mask)===(number(ip)&mask);};
export const LAN_REQUIRED='No permitted office route. Connect a remembered office LAN or click Refresh now to approve TCF VPN. For a new office LAN, stop collection and remember it in Connections & settings.';
const mac=value=>typeof value==='string'?value.replace(/[:-]/g,'').toUpperCase():'';
const validMac=value=>/^[0-9A-F]{12}$/.test(value)&&value!=='000000000000'&&(parseInt(value.slice(0,2),16)&1)===0;
export function effectiveRoute(ip,routes){
 const ranked=routes.filter(r=>contains(r.DestinationPrefix,ip)).sort((a,b)=>Number(b.DestinationPrefix.split('/')[1])-Number(a.DestinationPrefix.split('/')[1])||(a.RouteMetric+(a.InterfaceMetric??0))-(b.RouteMetric+(b.InterfaceMetric??0)));
 const selected=ranked[0];
 if(!selected)return null;
 const tied=ranked.filter(r=>r.DestinationPrefix===selected.DestinationPrefix&&r.RouteMetric+(r.InterfaceMetric??0)===selected.RouteMetric+(selected.InterfaceMetric??0));
 return tied.some(r=>r.InterfaceIndex!==selected.InterfaceIndex||r.InterfaceAlias!==selected.InterfaceAlias)?null:selected;
}
function selectedRoute(ip,routes){
 const selected=effectiveRoute(ip,routes);
 return selected?.NextHop==='0.0.0.0' && Number(selected.DestinationPrefix.split('/')[1])>=24 ? selected : null;
}
function networkIdentity(ip,route){
 const subnet=ip.split('.').slice(0,3).join('.')+'.0/24';
 // Windows PowerShell may unwrap a single item in a calculated property.
 const observed=route?.Gateways;
 const gateways=(Array.isArray(observed)?observed:observed?[observed]:[]).filter(g=>g&&typeof g.ip==='string'&&contains(subnet,g.ip)&&validMac(mac(g.mac)));
 if(gateways.length!==1)return null;
 return {subnet,gatewayIp:gateways[0].ip,gatewayMac:mac(gateways[0].mac)};
}
export function officeRoute(ip,interfaces,routes,{allowConnectedVpn=false,mode=allowConnectedVpn?'connected-vpn':'direct',trustedNetworks=[],officeLanOnly=false}={}){
 if(!/^192\.168\.(1|10)\.\d{1,3}$/.test(ip)||Number(ip.split('.').at(-1))<1||Number(ip.split('.').at(-1))>254)return null;
 if(!['auto','direct','connected-vpn'].includes(mode))return null;
 const selected=selectedRoute(ip,routes);if(!selected)return null;
 if(selected.InterfaceAlias==='TCF VPN'){
  if(officeLanOnly||mode==='direct'||!ip.startsWith('192.168.1.'))return null;
  const source=(interfaces[selected.InterfaceAlias]??[]).find(a=>a.family==='IPv4'&&!a.internal&&a.address.startsWith('192.168.2.')&&a.netmask==='255.255.255.255')?.address;
  return source?{source,transport:'connected-vpn',interfaceAlias:selected.InterfaceAlias}:null;
 }
 // An off-site Wi-Fi may use the same /24. VPN mode must wait when the tunnel
 // disappears instead of silently probing that unrelated local network.
 if(mode==='connected-vpn'&&ip.startsWith('192.168.1.'))return null;
 if(selected.PhysicalAdapter!==true||/(vpn|ppp|tunnel|wireguard|tailscale|tap|virtual|vethernet)/i.test(selected.InterfaceAlias))return null;
 const source=(interfaces[selected.InterfaceAlias]??[]).find(a=>a.family==='IPv4'&&!a.internal&&a.address!==ip&&a.netmask==='255.255.255.0'&&a.address.split('.').slice(0,3).join('.')===ip.split('.').slice(0,3).join('.'))?.address;
 if(!source)return null;
 if(mode==='auto'){
  const identity=networkIdentity(ip,selected);
  if(!identity||!trustedNetworks.some(n=>n.subnet===identity.subnet&&n.gatewayIp===identity.gatewayIp&&mac(n.gatewayMac)===identity.gatewayMac))return null;
 }
 return {source,transport:'direct',interfaceAlias:selected.InterfaceAlias};
}
export const officeSource=(ip,interfaces,table,options={})=>officeRoute(ip,interfaces,table,options)?.source??null;
export const directSource=(ip,interfaces,table)=>officeSource(ip,interfaces,table);

/** The DEV office collector may reach the one IAPF scanner through the remembered headquarters gateway. */
export function routedIapfSource(interfaces,table,trustedNetworks){
 const headquartersScanner='192.168.1.163';
 const headquartersGateway='192.168.1.1';
 const route=effectiveRoute('192.168.10.10',table);
 const office=selectedRoute(headquartersScanner,table);
 if(!office||route?.NextHop!==headquartersGateway||route.PhysicalAdapter!==true||
    route.InterfaceIndex!==office.InterfaceIndex||route.InterfaceAlias!==office.InterfaceAlias||
    networkIdentity(headquartersScanner,office)?.gatewayIp!==headquartersGateway)return null;
 return officeSource(headquartersScanner,interfaces,table,{mode:'auto',officeLanOnly:true,trustedNetworks});
}
// First enrollment captures a physical gateway identity. Later validation
// compares that identity instead of replacing it when a route changes.
export function currentOfficeNetworks(interfaces,table){
 return ['192.168.1.163','192.168.10.10'].flatMap(ip=>{
  if(!officeRoute(ip,interfaces,table,{mode:'direct'}))return [];
  const identity=networkIdentity(ip,selectedRoute(ip,table));return identity?[identity]:[];
 });
}
// Share only an in-flight read. Never reuse an old table after a network change.
export function createRouteReader(read){
 let pending;
 return ()=>pending??(pending=Promise.resolve().then(read).catch(()=>{
  throw Object.assign(new Error('Windows could not read the current network. Check the connection and try Refresh now.'),{networkRead:true});
 }).finally(()=>{pending=null;}));
}
const readRoutes=createRouteReader(async()=>{
 if(process.platform!=='win32')throw new Error(LAN_REQUIRED);
 const command="$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); $adapters=@{}; Get-NetAdapter -IncludeHidden | ForEach-Object {$adapters[[int]$_.ifIndex]=$_.HardwareInterface}; $metrics=@{}; Get-NetIPInterface -AddressFamily IPv4 | ForEach-Object {$metrics[[int]$_.InterfaceIndex]=$_.InterfaceMetric}; $table=@(Get-NetRoute -AddressFamily IPv4); $neighbors=@(Get-NetNeighbor -AddressFamily IPv4 | Where-Object {$_.State -in @('Reachable','Stale','Delay','Probe','Permanent')}); $gateways=@{}; foreach($r in $table){if($r.DestinationPrefix -eq '0.0.0.0/0' -and $r.NextHop -ne '0.0.0.0'){$n=$neighbors | Where-Object {$_.InterfaceIndex -eq $r.InterfaceIndex -and $_.IPAddress -eq $r.NextHop} | Select-Object -First 1; if($n){$gateways[[int]$r.InterfaceIndex]=@($gateways[[int]$r.InterfaceIndex])+@(@{ip=$r.NextHop;mac=$n.LinkLayerAddress})}}}; ConvertTo-Json -Depth 5 -Compress -InputObject @($table | Select-Object DestinationPrefix,InterfaceAlias,InterfaceIndex,NextHop,RouteMetric,@{n='InterfaceMetric';e={$metrics[[int]$_.InterfaceIndex]}},@{n='PhysicalAdapter';e={$adapters[[int]$_.InterfaceIndex] -eq $true}},@{n='Gateways';e={@($gateways[[int]$_.InterfaceIndex] | Where-Object {$_})}})";
 const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:25000,maxBuffer:256000});return JSON.parse(stdout);
});
export const routes=()=>readRoutes();
export async function officeAddress(options={}){
 try{
  const route=officeRoute('192.168.1.163',os.networkInterfaces(),await routes(),options);
  options.onSelected?.(route);
  if(!route)throw Object.assign(new Error(LAN_REQUIRED),{route:true});
  return route.source;
 }catch(e){options.onSelected?.(null);throw e;}
}
