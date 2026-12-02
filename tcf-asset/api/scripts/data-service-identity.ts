// Deployment preflight: select only the already-enrolled designated machine.
// No credential export, user grants, discovery, or remote device operation.
import { loadConfig } from '../src/config.ts'
import { createDatabase } from '../src/db/pool.ts'
const db=createDatabase(loadConfig())
try {
  const rows=await db.query<{id:string}>("SELECT id FROM network_collector_control WHERE lower(hostname)='tcf-itserver' ORDER BY id")
  if(rows.length!==1)throw Error('Exactly one existing TCF-ITSERVER enrollment is required; do not guess a machine identity.')
  process.stdout.write(`DATA_SERVICE_COLLECTOR_ID=${rows[0]!.id}\n`)
} finally { await db.close() }
