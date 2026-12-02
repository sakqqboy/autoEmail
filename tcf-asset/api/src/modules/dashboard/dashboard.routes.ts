/**
 * The home cards of spec 12.4: what the store holds, and what is waiting for
 * whoever is looking.
 *
 * It lives in its own module because it is the one answer that spans two: the
 * stock figures come from the stock module and the three waiting figures from
 * requisitions. Putting it in either would have made that module depend on the
 * other, and the dependency rule in ARCHITECTURE.md §8 runs one way only —
 * requisition → stock, never back.
 */
import { Router } from 'express'
import { z } from 'zod'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import { currentCount } from '../count/count.service.ts'
import { dashboardCounts as requisitionCounts } from '../requisition/requisition.service.ts'
import { storeFigures } from '../stock/stock.service.ts'

export function dashboardRoutes(db: Database): Router {
  const routes = Router()

  routes.get('/dashboard', async (request, response) => {
    const context = requestContext(db, request)
    const query = parse(
      z.object({ warehouseId: z.coerce.number().int().min(1).optional() }).strict(),
      request.query,
      'query'
    )
    const store = await storeFigures(context, query.warehouseId)
    const waiting = await requisitionCounts(context, store.warehouse?.id ?? null)
    const counting = store.warehouse ? await currentCount(context, store.warehouse.id) : null
    sendData(response, { ...store, requisitions: waiting, currentCount: counting })
  })

  return routes
}
