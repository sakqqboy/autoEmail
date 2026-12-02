const {DatabaseSync}=require('node:sqlite');
const {createHash}=require('node:crypto');
const {hostname}=require('node:os');
const {join}=require('node:path');
const {writeFileSync}=require('node:fs');

function readProof(dir,scanAt) {
  const att=new DatabaseSync(join(dir,'attendance.sqlite'),{readOnly:true});
  const net=new DatabaseSync(join(dir,'network.sqlite'),{readOnly:true});
  const id=db=>JSON.parse(db.prepare("SELECT value FROM meta WHERE key='collectorId'").get().value);
  try{
    const rows=att.prepare(`SELECT batch,sent,payload FROM scans
      WHERE substr(json_extract(payload,'$.recordTime'),1,19)=? LIMIT 2`).all(scanAt.toISOString().slice(0,19));
    if(rows.length!==1) throw new Error(rows.length?'Multiple scans at that second. Choose a distinct scan time.':'That scan has not appeared on this collector. Check the time or try again after upload.');
    const scan=rows[0];
    if(scan.sent!==1||!scan.batch)throw new Error('That scan is still waiting for its DEV receipt.');
    const record=JSON.parse(scan.payload);
    const fingerprint=createHash('sha256').update(JSON.stringify([record.deviceUserId,record.recordTime,record.status,record.punch])).digest('hex');
    const source=net.prepare(`SELECT id,batch,json_extract(payload,'$.internet') AS reading FROM snapshots
      WHERE sent=1 AND json_type(payload,'$.internet')='object' ORDER BY created_at DESC,id DESC LIMIT 1`).get();
    if(!source)throw new Error('DEV has not acknowledged an office Internet reading on this PC yet.');
    const reading=JSON.parse(source.reading),at=reading.samples.at(-1).at;
    const age=Date.now()-Date.parse(at);
    if(age>120000||age < -5000||reading.hostname.toLowerCase()!==hostname().toLowerCase()) throw new Error('Wait for a fresh office Internet reading from this PC.');
    return {host:reading.hostname,ip:reading.ip,scanAt:record.recordTime,batch:scan.batch,attendanceCollector:id(att),fingerprint,
      networkCollector:id(net),snapshot:source.id,networkBatch:source.batch,measuredAt:at};
  }finally{net.close();att.close();}
}

if(require.main===module) {
  try{
    const time=(process.env.TCF_TEST_SCAN_TIME||'').trim();
    if(!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time))throw new Error('Use HH:mm:ss from the scanner record.');
    const today=new Date(Date.now()+7*3600000).toISOString().slice(0,10);
    const proof=readProof(join(process.env.APPDATA,'TCF Connect Data Service DEV'),new Date(today+'T'+time+'+07:00'));
    const file=join(__dirname,`DEV-proof-${proof.host}-${today}-${time.replaceAll(':','')}.json`);
    writeFileSync(file,JSON.stringify(proof,null,2));
    console.log('Saved the two acknowledged uploads:',file);
  }catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={readProof};
