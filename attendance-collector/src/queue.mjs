import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';

export function normalize(row) {
 const deviceUserId=String(row.deviceUserId??'').normalize('NFKC').trim(),at=Date.parse(row.recordTime);
 const status=row.status??null,punch=row.punch??null;
 if(!deviceUserId||deviceUserId.length>128||!Number.isFinite(at)||[status,punch].some(v=>v!==null&&(!Number.isInteger(v)||v<0||v>255)))throw new Error('Invalid scanner record; collection paused.');
 const recordTime=new Date(at).toISOString();
 const record={deviceUserId,recordTime,status,punch};
 return {record,fingerprint:createHash('sha256').update(JSON.stringify([deviceUserId,recordTime,status,punch])).digest('hex')};
}
export class Queue {
 constructor(file){
  this.db=new DatabaseSync(file);
  this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS scans(id INTEGER PRIMARY KEY,fingerprint TEXT NOT NULL UNIQUE,payload TEXT NOT NULL,batch TEXT,sent INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS pending_scans ON scans(sent,id);`);
  if(!this.get('collectorId'))this.set('collectorId',randomUUID());
 }
 get(k){const r=this.db.prepare('SELECT value FROM meta WHERE key=?').get(k);return r?JSON.parse(r.value):null;}
 set(k,v){this.db.prepare('INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k,JSON.stringify(v));}
 transaction(fn){this.db.exec('BEGIN IMMEDIATE');try{const r=fn();this.db.exec('COMMIT');return r;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 enqueue(rows){return this.transaction(()=>{let added=0;const stmt=this.db.prepare('INSERT OR IGNORE INTO scans(fingerprint,payload) VALUES(?,?)');for(const row of rows){const n=normalize(row);added+=Number(stmt.run(n.fingerprint,JSON.stringify(n.record)).changes);}return added;});}
 batch(){return this.transaction(()=>{
  const old=this.db.prepare('SELECT payload FROM batches LIMIT 1').get();if(old)return JSON.parse(old.payload);
  const rows=this.db.prepare('SELECT id,payload FROM scans WHERE sent=0 ORDER BY id LIMIT 500').all();if(!rows.length)return null;
  const batchId=randomUUID(),payload={collectorId:this.get('collectorId'),batchId,records:rows.map(r=>JSON.parse(r.payload))};
  this.db.prepare('INSERT INTO batches VALUES(?,?)').run(batchId,JSON.stringify(payload));
  const mark=this.db.prepare('UPDATE scans SET batch=? WHERE id=?');for(const r of rows)mark.run(batchId,r.id);return payload;
 });}
 acknowledge(receipt){return this.transaction(()=>{
  const old=this.db.prepare('SELECT payload FROM batches WHERE id=?').get(receipt?.batchId??'');
  if(!old)throw new Error('Unrecognized server receipt.');const payload=JSON.parse(old.payload);
  if(receipt.protocol!==1||receipt.terminalId!=='tcf'||receipt.collectorId!==payload.collectorId||receipt.received!==payload.records.length||!Number.isInteger(receipt.added)||receipt.added<0||receipt.added>receipt.received)throw new Error('Invalid server receipt; records retained.');
  this.db.prepare('UPDATE scans SET sent=1 WHERE batch=?').run(payload.batchId);this.db.prepare('DELETE FROM batches WHERE id=?').run(payload.batchId);this.set('lastSentAt',new Date().toISOString());
 });}
 stats(){return {...this.db.prepare('SELECT count(*) AS total,coalesce(sum(sent=0),0) AS pending FROM scans').get(),lastSentAt:this.get('lastSentAt')};}
 *archivedScans(){for(const row of this.db.prepare('SELECT payload FROM scans ORDER BY id').iterate())yield JSON.parse(row.payload);}
 dailyScans(day,limit=200){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day))throw new Error('Invalid attendance date.');
  const start=new Date(day+'T00:00:00+07:00').toISOString(),end=new Date(Date.parse(start)+86400000).toISOString();
  const where="json_extract(payload,'$.recordTime') >= ? AND json_extract(payload,'$.recordTime') < ?";
  const total=this.db.prepare('SELECT count(*) AS total FROM scans WHERE '+where).get(start,end).total;
  const rows=this.db.prepare('SELECT fingerprint,payload FROM scans WHERE '+where+" ORDER BY json_extract(payload,'$.recordTime') DESC,id DESC LIMIT ?")
   .all(start,end,Math.max(1,Math.min(500,Math.trunc(limit)))).map(row=>({id:row.fingerprint,...JSON.parse(row.payload)}));
  return {total,rows};
 }
 close(){this.db.close();}
}
