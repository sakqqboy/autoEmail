const types={ROUTER:['Network infrastructure','Router','Office gateway and Internet access'],SWITCH:['Network infrastructure','Switch','Office LAN and connected devices'],ACCESS_POINT:['Network infrastructure','Access point','Office Wi-Fi and connected clients'],SERVER:['Servers & storage','Server / NAS','Server availability'],PRINTER:['Office services','Printer','Printer availability, toner and paper'],FINGER_SCANNER:['Attendance','Finger scanner','Attendance and Home arrivals'],OTHER:['Custom devices','Custom device','Configured availability check']};
export function deviceRows(config,snapshot,now=Date.now()){
 const rows=(config?.devices??[]).filter(d=>d.enabled&&types[d.kind]).map(d=>{
  const [group,type,task]=types[d.kind];
  const cloud=!!d.hpeSiteId&&!!d.hpeRemoteId;
  const h=cloud?snapshot?.hpe?.devices?.find(h=>h.siteId===d.hpeSiteId&&h.id===d.hpeRemoteId&&h.ip===d.ip):null;
  const reading=cloud?null:snapshot?.devices?.find(r=>r.id===d.id&&r.rowVersion===d.rowVersion&&r.ip===d.ip);
  const at=cloud?snapshot?.hpe?.lastSyncAt:reading?.checkedAt;
  const fresh=at&&now-Date.parse(at)<180000&&(!cloud||!snapshot.hpe.error);
  const state=cloud?(h&&fresh?(/^(up|online)$/i.test(h.status)?'UP':/^(down|offline)$/i.test(h.status)?'DOWN':'UNKNOWN'):'WAITING'):reading&&fresh?reading.state:'WAITING';
  let detail=cloud?'HPE device status and Wi-Fi details':d.method==='TCP'?'TCP '+d.port:'Ping availability';
  if(d.kind==='SERVER')detail+=' · Capacity and disk history need a local exporter';
  if(d.kind==='PRINTER')detail+=' · Toner and paper when available';
  const iapf=d.kind==='FINGER_SCANNER'&&d.ip==='192.168.10.10';
  if(d.kind==='FINGER_SCANNER'&&d.ip==='192.168.1.163')detail='Live attendance, catch-up and upload · TCP 4370';
  if(iapf)detail='TCP 5005 · Connectivity only';
  return {id:d.id,group,type,name:d.name||type,ips:[d.ip],state,task:iapf?'Scanner reachability':task,detail,at,error:cloud?snapshot?.hpe?.error:reading?.error};
 });
 const nas=rows.filter(r=>r.type==='Server / NAS'&&['192.168.1.128','192.168.1.129'].includes(r.ips[0]));
 if(nas.length===2){const first=nas[0],second=nas[1];first.name='Office NAS';first.ips.push(...second.ips);first.state=[first.state,second.state].includes('DOWN')?'DOWN':first.state===second.state?first.state:'WAITING';rows.splice(rows.indexOf(second),1);}
 return rows;
}
