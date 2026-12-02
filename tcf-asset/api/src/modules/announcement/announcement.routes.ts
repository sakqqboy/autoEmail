import { Router } from 'express'
import { z } from 'zod'
import { isAnnouncer } from '../../auth/guard.ts'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import * as service from './announcement.service.ts'
import { programAllowed } from '../app-control/program-access.ts'

/** TCF Connect's own department id, e.g. `hr`. Never this server's codes. */
const portalDepartment = z.string().trim().min(1).max(40).regex(/^[a-z-]+$/)

const newAnnouncement = z
  .object({
    sourceDepartment: z.enum(['accounting','audit','hr','it','legal','ma']).optional(),
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(8000),
    allDepartments: z.boolean().default(false),
    audience: z.array(portalDepartment).max(20).default([]),
    startsAt: z.iso.datetime({ offset: true }).optional(),
    endsAt: z.iso.datetime({ offset: true }).optional()
  })
  .refine((value) => value.allDepartments || value.audience.length > 0, 'Choose at least one department.')
  .refine((value) => !value.allDepartments || value.audience.length === 0, 'Do not select individual departments when all departments is selected.')
  .refine((value) => Boolean(value.startsAt) === Boolean(value.endsAt), 'Provide both start and end times.')
  .strict()

export function announcementRoutes(db: Database): Router {
  const routes = Router()

  /**
   * What this department has announced — its Announcement program's page.
   * Also carries `mayPost`, so the screen knows whether to offer the compose
   * box. `post` below checks the rank again; this is only what to draw.
   */
  routes.get('/announcements/posted-by/:department', async (request, response) => {
    const department = parse(portalDepartment, request.params.department ?? '', 'path')
    const context = requestContext(db, request)
    sendData(response, {
      mayPost:
        context.caller.programAccess ? programAllowed(context.caller, `announcement-${department}`, true) : isAnnouncer(context.caller) &&
        context.caller.department?.portalDepartment === department,
      // What the directory records them as, so a refusal can name it. The
      // screen must not work the rank out from a job title — see the note in
      // `rank.ts` about `tcg_role` being a level, not a title.
      yourLevel: context.caller.user.tcgRole,
      announcements: await service.postedBy(context, department)
    })
  })

  /** What has been addressed to the caller — the home screen's panel. */
  routes.get('/announcements/for-me', async (request, response) => {
    sendData(response, await service.forMe(requestContext(db, request)))
  })

  routes.post('/announcements', async (request, response) => {
    const input = parse(newAnnouncement, request.body)
    response.status(201)
    sendData(response, await service.post(requestContext(db, request), input))
  })

  return routes
}
