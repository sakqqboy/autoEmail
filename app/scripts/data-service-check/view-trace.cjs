const centralOrigin = 'https://kpconnext.com';
const relevant = /^\/api\/v1\/(?:network-monitor-viewer(?:\/(?:live|incidents))?|workforce\/(?:presence|member-status|attendance)|scanner-attendance\/(?:settings|terminals\/(?:tcf|iapf)\/(?:state|scans|export)))$/;
const sections = ['internet','devices','office','servers','summary','monitor','hpe-status'];
const clock = () => new Date().toLocaleTimeString('en-GB', {timeZone:'Asia/Bangkok'});
function print(...parts) {
  const line=parts.join(' ');
  console.log(line);
  if(process.env.TCF_DATA_SERVICE_TRACE_FILE){
    try{require('node:fs').appendFileSync(process.env.TCF_DATA_SERVICE_TRACE_FILE,line+'\n','utf8');}
    catch{console.warn('DEV check could not write its trace file.');}
  }
}

function describe(url, data) {
  const parts = [];
  const q = url.searchParams;
  if (url.pathname.includes('/network-monitor')) {
    const section = q.get('section');
    parts.push('section=' + (sections.includes(section) ? section : section ? 'unknown' : 'ALL'));
  }
  for (const key of ['from','to','startDate','endDate']) {
    if (/^\d{4}-\d\d-\d\d$/.test(q.get(key) || '')) parts.push(key+'='+q.get(key));
  }
  for (const key of ['limit','offset']) if (/^\d+$/.test(q.get(key)||'')) parts.push(key+'='+q.get(key));
  if(q.get('search')) parts.push('search=applied');
  if(q.get('summary')==='true') parts.push('summary=true');
  if (Array.isArray(data)) {
    parts.push('rows='+data.length);
    const allowed=['id','name','enabled','kind','ip','status','incidentId'];
    if(data.length) parts.push('rowShape='+(data.every(row=>row && Object.keys(row).every(k=>allowed.includes(k)))?'compact':'detail'));
  } else if (data && typeof data==='object') {
    // Report property names from a fixed set and array lengths, never row values or search text.
    for(const key of ['samples','internetSource','monitor','hpe','printers','servers','discovery','terminals','records','employees','summary','total','status','arrivals','departures','pendingReviews']) {
      const value=data[key];
      if(value==null)continue;
      parts.push(Array.isArray(value)?key+'='+value.length:key==='hpe'&&Array.isArray(value.devices)?'hpe.devices='+value.devices.length:key);
    }
  }
  return parts.join(' ');
}

function enable() {
  const original=globalThis.fetch;
  print('[DEV CHECK] Viewing requests to', centralOrigin + '/api/v1.', 'Times are Bangkok time.');
  globalThis.fetch=async function(input, init) {
    const address=typeof input==='string' || input instanceof URL ? input.toString() : input.url;
    const url=URL.canParse(address)?new URL(address):null;
    if(!url || url.origin!==centralOrigin || !url.pathname.startsWith('/api/v1/')) return original(input, init);
    const tracked=relevant.test(url.pathname);
    const group=url.pathname.split('/')[3];
    const safePath=tracked?url.pathname.slice('/api/v1'.length):'/'+(/^[a-z][a-z-]{0,40}$/.test(group)?group:'other')+' (other API)';
    const label=(init?.method || input?.method || 'GET')+' '+safePath;
    let response;
    try { response=await original(input,init); }
    catch(error){print('[DEV CHECK]',clock(),label,'transport failed');throw error;}
    const json=response.json.bind(response);
    response.json=async()=>{
      const payload=await json();
      print('[DEV CHECK]',clock(),label,response.status,describe(url,payload?.data));
      return payload;
    };
    return response;
  };
}
module.exports={enable};
