import { resolve } from 'node:path'
import base from '../../electron.vite.config'

// Only used by the acceptance launcher. Keep the normal viewer entry, profile and API.
const main = base.main
const observer = resolve('scripts/data-service-check/view-trace.cjs')
export default {
  ...base,
  main: {
    ...main,
    build: {
      ...main?.build,
      rollupOptions: {
        ...main?.build?.rollupOptions,
        output: { banner: `if(process.env.TCF_DATA_SERVICE_TRACE==='1') require(${JSON.stringify(observer)}).enable();` }
      }
    }
  }
}
