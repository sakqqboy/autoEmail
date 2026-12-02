/**
 * Department announcements.
 *
 * Three rules, and all three are here rather than in the client:
 *
 *  1. **Only Assistant Senior and above may post.** `requireAnnouncer` in
 *     `auth/guard.ts`, from the rank the TCG directory gives the person. TCF
 *     Connect hides the compose box from everybody else, which is a courtesy.
 *  2. **An announcement is posted by a department, not by a person alone.** It
 *     goes out from whichever department the directory places the author in,
 *     and the author cannot choose a different one — "IT says" is a claim about
 *     IT, and the only person who may make it is somebody IT contains.
 *  3. **The author picks who sees it, and always sees it themselves.** An empty
 *     audience is refused rather than quietly meaning "everybody": there is no
 *     wording of "announce this to nobody" that is not a mistake.
 */
import type { RequestContext } from '../../common/context.ts'
import { requireAnnouncer } from '../../auth/guard.ts'
import { ApiError } from '../../common/errors.ts'
import * as repository from './announcement.repository.ts'
import { requireProgram } from '../app-control/program-access.ts'

export interface NewAnnouncement {
  sourceDepartment?: string
  title: string
  body: string
  /** TCF Connect's own department ids — `hr`, `it`, `accounting`, … */
  audience: string[]
  allDepartments: boolean
  startsAt?: string
  endsAt?: string
}

export async function postedBy(context: RequestContext, portalDepartment: string): Promise<repository.AnnouncementRow[]> {
  const departments = await repository.portalDepartments(context.db)
  const from = departments.find((department) => department.portalDepartment === portalDepartment)
  if (!from) throw ApiError.notFound(`There is no department called "${portalDepartment}".`)
  return repository.announcementsPostedBy(
    context.db,
    context.caller.user.id,
    context.caller.user.departmentId,
    from.id
  )
}

export async function forMe(context: RequestContext): Promise<repository.AnnouncementRow[]> {
  if (context.caller.user.departmentId === null) {
    // Not an error: somebody the directory has not placed yet simply has no
    // announcements addressed to them, and an empty home panel says that
    // better than a red banner does.
    return []
  }
  return repository.announcementsForMe(context.db, context.caller.user.id, context.caller.user.departmentId)
}

export async function post(context: RequestContext, input: NewAnnouncement): Promise<repository.AnnouncementRow> {
  const source = input.sourceDepartment ?? context.caller.department?.portalDepartment
  if (context.caller.programAccess) requireProgram(context.caller, `announcement-${source}`, true)
  else {
    requireAnnouncer(context.caller)
    if (input.sourceDepartment && input.sourceDepartment !== context.caller.department?.portalDepartment) throw ApiError.forbidden('Access to this department is not granted.')
  }
  const from = (await repository.portalDepartments(context.db)).find(department => department.portalDepartment === source)
  if (!from) throw ApiError.validation('Choose a valid source department.')

  const startsAt = input.startsAt ? new Date(input.startsAt) : new Date()
  const endsAt = input.endsAt ? new Date(input.endsAt) : new Date(startsAt.getTime() + 2 * 24 * 60 * 60 * 1000)
  if (endsAt.getTime() <= startsAt.getTime() || endsAt.getTime() - startsAt.getTime() > 2 * 24 * 60 * 60 * 1000) {
    throw ApiError.validation('The display period must be longer than zero and no more than two days.')
  }
  if (endsAt.getTime() <= Date.now()) throw ApiError.validation('The end time must be in the future.')

  const departments = await repository.portalDepartments(context.db)
  const wanted = [...new Set(input.audience)]
  const audienceIds: number[] = []
  for (const portalDepartment of wanted) {
    const match = departments.find((department) => department.portalDepartment === portalDepartment)
    if (!match) throw ApiError.validation(`There is no department called "${portalDepartment}".`)
    audienceIds.push(match.id)
  }
  if (!input.allDepartments && audienceIds.length === 0) {
    throw ApiError.validation('Choose at least one department to announce this to.')
  }

  const id = await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) =>
      repository.insertAnnouncement(client, {
        departmentId: from.id,
        postedBy: context.caller.user.id,
        title: input.title.trim(),
        body: input.body.trim(),
        audienceIds,
        allDepartments: input.allDepartments,
        startsAt,
        endsAt
      })
  )

  const written = await repository.announcementById(
    context.db,
    context.caller.user.id,
    context.caller.user.departmentId,
    id
  )
  if (!written) throw ApiError.internal('an announcement was written but could not be read back')
  return written
}
