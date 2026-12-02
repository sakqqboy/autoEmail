export function localMode(base,token,{realScanner=false}={}){
 const url=new URL(base);
 if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.pathname!=='/api/v1'||url.username||url.password||url.search||url.hash||!token)throw new Error('Launch Local.cmd is required for Local mode.');
 let deliver=null;const history=[];
 return {base,token,realScanner,
  dependencies:realScanner?undefined:{address:()=> '127.0.0.1',reader:async()=>[...history],live:(_options,onRecord)=>{
   const connection={lastProbe:Date.now(),error:null,open:async()=>{deliver=onRecord;},probe:async()=>{connection.lastProbe=Date.now();},close:()=>{deliver=null;},fail:error=>{connection.error=error;deliver=null;}};return connection;
  }},
  scan(id){if(realScanner)throw new Error('Simulated scans are disabled for the real terminal.');if(!['DEV00017','DEV00999'].includes(id))throw new Error('Choose a Local sample employee.');if(!deliver)throw new Error('Start collection before simulating a scan.');
   const row={deviceUserId:id,recordTime:new Date().toISOString(),status:1,punch:0};history.push(row);deliver(row);return row;
  },
  async records(){const r=await fetch(base+'/scanner-attendance/terminals/tcf/scans?limit=10',{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(10000)});const payload=await r.json();if(!r.ok||!payload.success)throw new Error('Local records could not be read.');return payload.data.records;}
 };
}
