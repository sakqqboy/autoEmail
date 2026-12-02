import { app } from 'electron'
import { join } from 'node:path'
import { restoreSession, readSession } from '../src/main/auth/session'
import { requestFromRenderer } from '../src/main/api/tcf-asset'
app.setPath('userData', join(app.getPath('appData'), 'tcf-connect'))
void app.whenReady().then(async () => {
  await restoreSession()
  if (!readSession()) throw new Error('Sign in before running this read-only check.')
  const settings = await requestFromRenderer<{ services: { serviceId: string; providerName: string }[] }>({ path: '/email-provisioning/settings' })
  for (const service of settings.services) {
    const mailboxes = await requestFromRenderer<{ addresses: string[] }>({
      method: 'POST', path: `/email-provisioning/services/${encodeURIComponent(service.serviceId)}/mailboxes`, body: {}
    })
    const address = mailboxes.addresses[0]
    if (!address) throw new Error('The configured provider has no mailboxes to verify.')
    const result = await requestFromRenderer<{ providerName: string; simulated: boolean }>({
      method: 'POST', path: '/email-password-reset/check', body: { address }
    })
    console.log(JSON.stringify({ mailboxVerified: true, provider: result.providerName, simulated: result.simulated, resetPerformed: false }))
  }
  app.exit(0)
}).catch((error) => { console.error(error.message); app.exit(1) })
