// Readiness is based on this process's successful work, never on an old queue.
export function readiness(scanner,network,{since=0,refreshing=false}={}){
 const checks=[
  {name:'TCF scanner',ready:scanner.running&&scanner.reader==='Listening'&&!scanner.readerError&&scanner.readVerifiedAt>=since&&scanner.readVerifiedAt>0,detail:scanner.readerError||scanner.reader},
  {name:'Attendance upload',ready:scanner.running&&scanner.upload==='Connected'&&!scanner.uploadError&&!scanner.pending&&scanner.uploadVerifiedAt>=since&&scanner.uploadVerifiedAt>0,detail:scanner.uploadError||(scanner.pending?'Sending queued scans':scanner.upload)},
  {name:'Network Monitor',ready:network.running&&!network.uploadError&&!network.pending&&network.configVerifiedAt>=since&&network.readVerifiedAt>=since&&network.uploadVerifiedAt>=network.readVerifiedAt&&network.readVerifiedAt>0,detail:network.uploadError||(network.pending?'Sending queued snapshots':!network.readVerifiedAt?'Waiting for a measurement':'Device register and upload checked')}
 ];
 const active=scanner.permissionDenied?checks.slice(2):checks;
 const failed=active.filter(c=>!c.ready);
 return {ready:!refreshing&&!failed.length,refreshing,checks:scanner.permissionDenied?[{name:'Attendance',ready:false,skipped:true,detail:'Paused for this account. Existing queue retained.'},...active]:checks,detail:refreshing?'Refreshing connections and sending the latest readings…':failed.length?failed.map(c=>c.name+': '+c.detail).join('\n'):scanner.permissionDenied?'Network Monitor upload confirmed. Attendance is paused because this account lacks permission. Existing scans are retained.':'Scanner listening. Attendance and Network Monitor uploads confirmed.'};
}

export function createRefresh({runner,network,central,changed=()=>{}}){
 let pending=null,since=0;
 return {get busy(){return !!pending;},get since(){return since;},run(){
  if(pending)return pending;
  since=Date.now();central.renewAfter=0;
  pending=Promise.all([runner.refresh(),network.refresh()]).finally(()=>{pending=null;changed();});
  changed();return pending;
 }};
}
