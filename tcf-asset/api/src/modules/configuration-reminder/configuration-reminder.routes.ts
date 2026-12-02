import { Router } from 'express'
import { z } from 'zod'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import type { SecretVault } from '../../common/secret-vault.ts'
import { parse, pathId } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import type { MailboxProvider } from '../provisioning/thaidata.provider.ts'
import type { ThaiDataLogin } from '../provisioning/thaidata-login.ts'
import * as service from './configuration-reminder.service.ts'

const configuration = z.object({
  kind: z.enum(['PERMANENT', 'EXPIRING']),
  programName: z.string().trim().min(1).max(120),
  configurationName: z.string().trim().min(1).max(160),
  expiresOn: z.iso.date().nullish(),
  details: z.string().trim().max(2000).nullish()
}).strict()

const completeConfiguration = z.object({ status: z.literal('COMPLETED') }).strict()
const directAdminCredential = z.object({
  login: z.string().trim().min(1).max(120),
  loginKey: z.string().trim().min(8).max(4000)
}).strict()
const thaiDataCredential = z.object({
  token: z.string().trim().min(20).max(8000)
}).strict()
const thaiDataRenewalAccount = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(4000)
}).strict()
const thaiDataRenewalConfirmation = z.object({
  challengeId: z.string().uuid(),
  code: z.string().regex(/^\d{6}$/)
}).strict()

export function configurationReminderRoutes(
  db: Database,
  vault: SecretVault,
  providers: {
    directAdmin: { credentials: service.DirectAdminCredentialStore; provider: MailboxProvider }
    thaiData: {
      credentials: service.ThaiDataCredentialStore
      provider: MailboxProvider
      login: ThaiDataLogin
    }
  }
): Router {
  const routes = Router()
  routes.use('/configuration-reminders', (_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store')
    next()
  })

  routes.get('/configuration-reminders/for-me', async (request, response) => {
    sendData(response, await service.forMe(requestContext(db, request)))
  })

  routes.get('/configuration-reminders/directadmin-credential', async (request, response) => {
    sendData(response, await service.directAdminStatus(requestContext(db, request), vault))
  })

  routes.put('/configuration-reminders/directadmin-credential', async (request, response) => {
    sendData(response, await service.setDirectAdminCredential(
      requestContext(db, request),
      vault,
      parse(directAdminCredential, request.body)
    ))
  })

  routes.post('/configuration-reminders/directadmin-credential/test', async (request, response) => {
    sendData(response, await service.testDirectAdminConnection(
      requestContext(db, request), providers.directAdmin.credentials, providers.directAdmin.provider
    ))
  })

  routes.get('/configuration-reminders/thaidata-credential', async (request, response) => {
    sendData(response, await service.thaiDataStatus(requestContext(db, request), vault))
  })

  routes.put('/configuration-reminders/thaidata-credential', async (request, response) => {
    sendData(response, await service.setThaiDataCredential(
      requestContext(db, request), vault, parse(thaiDataCredential, request.body)
    ))
  })

  routes.post('/configuration-reminders/thaidata-credential/test', async (request, response) => {
    sendData(response, await service.testThaiDataConnection(
      requestContext(db, request), providers.thaiData.credentials, providers.thaiData.provider
    ))
  })

  routes.post('/configuration-reminders/thaidata-credential/renew', async (request, response) => {
    sendData(response, await service.renewThaiDataCredential(
      requestContext(db, request), vault, providers.thaiData.login, providers.thaiData.provider
    ))
  })

  routes.post('/configuration-reminders/thaidata-credential/renew/confirm', async (request, response) => {
    sendData(response, await service.confirmThaiDataRenewal(
      requestContext(db, request),
      vault,
      providers.thaiData.login,
      providers.thaiData.provider,
      parse(thaiDataRenewalConfirmation, request.body)
    ))
  })

  routes.get('/configuration-reminders/thaidata-renewal-account', async (request, response) => {
    sendData(response, await service.thaiDataRenewalAccountStatus(requestContext(db, request), vault))
  })

  routes.put('/configuration-reminders/thaidata-renewal-account', async (request, response) => {
    sendData(response, await service.setThaiDataRenewalAccount(
      requestContext(db, request), vault, parse(thaiDataRenewalAccount, request.body)
    ))
  })

  routes.get('/configuration-reminders', async (request, response) => {
    sendData(response, await service.list(requestContext(db, request)))
  })

  routes.post('/configuration-reminders', async (request, response) => {
    response.status(201)
    sendData(response, await service.create(requestContext(db, request), parse(configuration, request.body)))
  })

  routes.put('/configuration-reminders/:id', async (request, response) => {
    sendData(response, await service.update(
      requestContext(db, request),
      pathId(request.params.id),
      parse(configuration, request.body)
    ))
  })

  routes.patch('/configuration-reminders/:id', async (request, response) => {
    parse(completeConfiguration, request.body)
    sendData(response, await service.complete(requestContext(db, request), pathId(request.params.id)))
  })

  return routes
}
