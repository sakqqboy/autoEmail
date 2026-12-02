import { Router } from 'express'
import { z } from 'zod'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import * as service from './chat.service.ts'
import { chatUpdates } from './chat.updates.ts'

const target = z.string().trim().min(1).max(200)
const presence = z.enum(['online', 'busy', 'offline'])

export function chatRoutes(db: Database): Router {
  const routes = Router()

  routes.get('/chat/updates', async (request, response) => {
    const query = parse(z.object({ revision: z.string().max(100).optional() }).strict(), request.query, 'query')
    const controller = new AbortController()
    const close = (): void => controller.abort()
    response.on('close', close)
    try {
      const result = await chatUpdates(requestContext(db, request), query.revision ?? '', controller.signal)
      if (!controller.signal.aborted) { response.setHeader('Cache-Control', 'no-store'); sendData(response, result) }
    } finally { response.off('close', close) }
  })

  // Before `/chat/with/:tcgUserId`, or Express would read "conversations" and
  // "unread" as somebody's user id.
  routes.get('/chat/conversations', async (request, response) => {
    sendData(response, await service.conversations(requestContext(db, request)))
  })

  routes.get('/chat/unread', async (request, response) => {
    sendData(response, await service.unread(requestContext(db, request)))
  })

  routes.get('/chat/presence', async (request, response) => {
    sendData(response, await service.presence(requestContext(db, request)))
  })

  routes.put('/chat/presence', async (request, response) => {
    const input = parse(z.object({ status: presence }).strict(), request.body)
    sendData(response, await service.setPresence(requestContext(db, request), input.status))
  })
  routes.post('/chat/presence/sessions',async(request,response)=>{
    const input=parse(z.object({sessionId:z.string().uuid()}).strict(),request.body)
    sendData(response,await service.presenceSession(requestContext(db,request),input.sessionId))
  })
  routes.delete('/chat/presence/sessions/:sessionId',async(request,response)=>{
    const id=parse(z.string().uuid(),request.params.sessionId,'path')
    sendData(response,await service.presenceSession(requestContext(db,request),id,true))
  })

  routes.post('/chat/with/:tcgUserId/read', async (request, response) => {
    const tcgUserId = parse(target, request.params.tcgUserId ?? '', 'path')
    const input = parse(z.object({ throughId: z.number().int().min(0).optional() }).strict(), request.body ?? {})
    sendData(response, await service.markRead(requestContext(db, request), tcgUserId, input.throughId))
  })

  routes.get('/chat/with/:tcgUserId', async (request, response) => {
    const tcgUserId = parse(target, request.params.tcgUserId ?? '', 'path')
    const query = parse(z.object({ afterId: z.coerce.number().int().min(0).optional() }).strict(), request.query, 'query')
    sendData(response, await service.conversation(requestContext(db, request), tcgUserId, query.afterId ?? 0))
  })

  routes.post('/chat/with/:tcgUserId', async (request, response) => {
    const tcgUserId = parse(target, request.params.tcgUserId ?? '', 'path')
    const input = parse(z.object({ body: z.string().trim().min(1).max(4000) }).strict(), request.body)
    response.status(201)
    sendData(response, await service.send(requestContext(db, request), tcgUserId, input.body))
  })

  return routes
}
