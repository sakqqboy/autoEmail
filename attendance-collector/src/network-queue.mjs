import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
export class NetworkQueue {
 constructor(file){this.db=new DatabaseSync(file);this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY,payload TEXT NOT NULL,sent INTEGER NOT NULL DEFAULT 0,batch TEXT,created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS pending_network_samples ON snapshots(created_at,id) WHERE sent=0;`);if(!this.get('collectorId'))this.set('collectorId',randomUUID());}
 get(k){const r=this.db.prepare('SELECT value FROM meta WHERE key=?').get(k);return r?JSON.parse(r.value):null;}
 set(k,v){this.db.prepare('INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k,JSON.stringify(v));}
 transaction(fn){this.db.exec('BEGIN IMMEDIATE');try{const result=fn();this.db.exec('COMMIT');return result;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 enqueue(s){if(!s.id||!Number.isFinite(Date.parse(s.observedAt))||!Array.isArray(s.devices))throw new Error('Invalid network snapshot.');const payload=JSON.stringify(s);if(payload.length>1000000)throw new Error('Snapshot too large; collection paused.');this.db.prepare('INSERT INTO snapshots(id,payload,created_at) VALUES(?,?,?)').run(s.id,payload,s.observedAt);}
 batch(){return this.transaction(()=>{const old=this.db.prepare('SELECT payload FROM batches LIMIT 1').get();if(old)return JSON.parse(old.payload);
  // Keep the raw archive. For an outage backlog, send the newest state of each
  // device/source, outstanding discovery results and the graph's display window.
  // An in-flight batch was returned above and can never change on retry.
  if(this.db.prepare('SELECT 1 FROM snapshots WHERE sent=0 LIMIT 1 OFFSET 1').get()){
   this.db.prepare(`WITH pending AS MATERIALIZED (
     SELECT id,created_at,payload FROM snapshots WHERE sent=0 AND batch IS NULL
    ), sources AS (
     SELECT p.id,p.created_at,'device:'||json_extract(d.value,'$.id') AS source FROM pending p,json_each(p.payload,'$.devices') d
     UNION ALL SELECT p.id,p.created_at,'server:'||json_extract(s.value,'$.id') FROM pending p,json_each(p.payload,'$.servers') s
     UNION ALL SELECT id,created_at,'hpe' FROM pending WHERE json_type(payload,'$.hpe')='object'
     UNION ALL SELECT id,created_at,'internet:'||json_extract(payload,'$.internet.ip') FROM pending WHERE json_type(payload,'$.internet')='object'
     UNION ALL SELECT id,created_at,'discovery:'||json_extract(payload,'$.discovery.requestId') FROM pending WHERE json_type(payload,'$.discovery')='object'
     UNION ALL SELECT id,created_at,'cycle' FROM pending WHERE json_type(payload,'$.internet') IS NULL
    ), ranked AS (
     SELECT id,row_number() OVER(PARTITION BY source ORDER BY created_at DESC,id DESC) AS position FROM sources
    ), keep AS (
     SELECT id FROM ranked WHERE position=1 UNION SELECT id FROM pending WHERE created_at>=? AND json_type(payload,'$.internet')='object'
    ) UPDATE snapshots SET sent=2 WHERE sent=0 AND batch IS NULL AND id NOT IN (SELECT id FROM keep)`).run(new Date(Date.now()-7*60000).toISOString());
  }
  const rows=this.db.prepare('SELECT id,payload FROM snapshots WHERE sent=0 ORDER BY created_at DESC,id DESC LIMIT 10').all();if(!rows.length)return null;
  const p={protocol:1,collectorId:this.get('collectorId'),batchId:randomUUID(),snapshots:rows.map(r=>JSON.parse(r.payload))};this.db.prepare('INSERT INTO batches VALUES(?,?)').run(p.batchId,JSON.stringify(p));
  for(const r of rows)this.db.prepare('UPDATE snapshots SET batch=? WHERE id=?').run(p.batchId,r.id);return p;});}
 acknowledge(r){this.transaction(()=>{const old=this.db.prepare('SELECT payload FROM batches WHERE id=?').get(r?.batchId??'');if(!old)throw new Error('Unknown network receipt.');const p=JSON.parse(old.payload);
  if(r.protocol!==1||r.collectorId!==p.collectorId||r.received!==p.snapshots.length)throw new Error('Invalid network receipt; pending data retained.');
  this.db.prepare('UPDATE snapshots SET sent=1 WHERE batch=?').run(p.batchId);this.db.prepare('DELETE FROM batches WHERE id=?').run(p.batchId);this.set('lastSentAt',new Date().toISOString());});}
 stats(){return {...this.db.prepare('SELECT count(*) AS total,coalesce(sum(sent=0),0) AS pending FROM snapshots').get(),lastSentAt:this.get('lastSentAt')};}
 close(){this.db.close();}
}
