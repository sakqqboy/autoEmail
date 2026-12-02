const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {createRequire}=require('node:module');
async function verify(proof){
  const url=new URL(process.env.DATABASE_URL);
  if(url.hostname!=='127.0.0.1'||url.port!=='5440'||url.pathname!=='/tcf_asset')throw new Error('This check requires the local DEV tcf_asset database.');
  const {Client}=createRequire(resolve(__dirname,'../../../tcf-asset/api/package.json'))('pg');
  const db=new Client({connectionString:url.href,connectionTimeoutMillis:5000,statement_timeout:10000});
  await db.connect();
  try{
    await db.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const r=await db.query(`SELECT
      EXISTS(SELECT FROM attendance_ingest_receipts WHERE terminal_id='tcf' AND collector_id=$1 AND batch_id=$2 AND received>0) AS attendance_receipt,
      (SELECT count(*)=1 FROM terminal_scans WHERE terminal_id='tcf' AND scanned_at=$3 AND fingerprint=$4) AS unique_scan,
      EXISTS(SELECT FROM network_office_batches WHERE collector_id=$5 AND batch_id=$6 AND received>0) AS network_receipt,
      EXISTS(SELECT FROM network_office_snapshots WHERE collector_id=$5 AND id=$7) AS network_snapshot,
      EXISTS(SELECT FROM network_office_internet_readings WHERE collector_id=$5 AND source_ip=$8::inet AND hostname=$9 AND measured_at=$10) AS office_measurement`,
      [proof.attendanceCollector,proof.batch,proof.scanAt,proof.fingerprint,proof.networkCollector,proof.networkBatch,proof.snapshot,proof.ip,proof.host,proof.measuredAt]);
    await db.query('COMMIT');
    return r.rows[0];
  }finally{await db.end();}
}
if(require.main===module)(async()=>{
  const proof=JSON.parse(readFileSync(process.argv[2],'utf8'));
  const checks=await verify(proof);
  for(const [name,ok] of Object.entries(checks))console.log(ok?'PASS':'FAIL',name);
  if(!Object.values(checks).every(Boolean))process.exitCode=1;
})().catch(e=>{console.error('DEV receipt check failed:',e.message);process.exitCode=1;});
module.exports={verify};
