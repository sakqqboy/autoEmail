import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

/**
 * Department announcements end to end.
 *
 * The rules being checked are the customer's, and each of them is a thing the
 * client could be made to ignore: who may post, which department it goes out
 * from, and who can read it afterwards.
 */
let server: TestServer

beforeAll(async () => {
  await freshDatabase()
  server = await startServer()
  // Explicit view grants let this suite test audience visibility independently.
  await server.db.query("UPDATE program_catalog SET scope='public' WHERE module_id='announcement-hr'")
  await server.db.query("UPDATE department_program_access SET level='view' WHERE module_id='announcement-hr' AND department IN ('accounting','legal')")
  server.directory.set(
    [
      // Senior enough to post, in HR.
      person({ tcgUserId: 'u-hr-boss', employeeCode: 'ANN-1', displayName: 'Hana HR', department: 'HR Department', role: 'Management' }),
      // Exactly on the floor the customer set.
      person({ tcgUserId: 'u-hr-asst', employeeCode: 'ANN-2', displayName: 'Anan HR', department: 'HR Department', role: 'Assistant Senior' }),
      // One step below it.
      person({ tcgUserId: 'u-hr-junior', employeeCode: 'ANN-3', displayName: 'Jun HR', department: 'HR Department', role: 'Junior' }),
      // In a department the announcement will be addressed to.
      person({ tcgUserId: 'u-acc', employeeCode: 'ANN-4', displayName: 'Achara Accounting', department: 'Accounts Department', role: 'Senior' }),
      // In a department it will not.
      person({ tcgUserId: 'u-legal', employeeCode: 'ANN-5', displayName: 'Lek Legal', department: 'Legal Department', role: 'Senior' })
    ],
    'u-hr-boss'
  )
  for (const token of ['t-hr-boss', 't-hr-asst', 't-hr-junior', 't-acc', 't-legal']) {
    await server.call('/auth/me', { token })
  }
})

afterAll(async () => {
  await server?.close()
})

describe('posting an announcement', () => {
  it('goes out from the poster’s own department, to the departments they chose', async () => {
    const posted = await server.call('/announcements', {
      token: 't-hr-boss',
      method: 'POST',
      body: { title: 'Songkran holiday', body: 'The office is closed 13–15 April.', audience: ['hr', 'accounting'] }
    })
    expect(posted.status).toBe(201)
    expect(posted.body.data).toMatchObject({
      title: 'Songkran holiday',
      fromDepartment: 'hr',
      postedByName: 'Hana HR',
      // Reference-data order, not the order the poster clicked: the audience
      // is read back through `departments.id`, so it is the same list however
      // the chips were ticked.
      audience: ['accounting', 'hr'],
      mine: true
    })
  })

  it('uses the department grant for both senior and junior employees', async () => {
    const assistant = await server.call('/announcements', {
      token: 't-hr-asst',
      method: 'POST',
      body: { title: 'Timesheets', body: 'Due Friday.', audience: ['hr'] }
    })
    expect(assistant.status).toBe(201)

    const junior = await server.call('/announcements', {
      token: 't-hr-junior',
      method: 'POST',
      body: { title: 'Lunch', body: 'Anyone?', audience: ['hr'] }
    })
    expect(junior.status).toBe(201)
  })

  it('refuses an announcement addressed to nobody, or to a department that does not exist', async () => {
    expect(
      (await server.call('/announcements', {
        token: 't-hr-boss', method: 'POST', body: { title: 'x', body: 'y', audience: [] }
      })).status
    ).toBe(400)
    // 400, the API's VALIDATION_ERROR — see the status table in
    // `common/errors.ts`. A department that does not exist is a bad request,
    // not an unprocessable one.
    expect(
      (await server.call('/announcements', {
        token: 't-hr-boss', method: 'POST', body: { title: 'x', body: 'y', audience: ['marketing'] }
      })).status
    ).toBe(400)
  })

  it('refuses a blank title or body', async () => {
    for (const body of [
      { title: '   ', body: 'y', audience: ['hr'] },
      { title: 'x', body: '   ', audience: ['hr'] },
      { title: 'x'.repeat(201), body: 'y', audience: ['hr'] }
    ]) {
      expect((await server.call('/announcements', { token: 't-hr-boss', method: 'POST', body })).status).toBe(400)
    }
  })
})

describe('reading announcements', () => {
  it('reaches a department it was addressed to, and not one it was not', async () => {
    const accounting = await server.call('/announcements/for-me', { token: 't-acc' })
    expect(accounting.status).toBe(200)
    expect((accounting.body.data as { title: string }[]).map((row) => row.title)).toContain('Songkran holiday')

    const legal = await server.call('/announcements/for-me', { token: 't-legal' })
    expect((legal.body.data as unknown[]).length).toBe(0)
  })

  it('shows a department everything it has posted, newest first', async () => {
    const hr = await server.call('/announcements/posted-by/hr', { token: 't-hr-boss' })
    expect(hr.status).toBe(200)
    const data = hr.body.data as { mayPost: boolean; announcements: { title: string }[] }
    expect(data.announcements.map((row) => row.title)).toEqual(['Lunch', 'Timesheets', 'Songkran holiday'])
  })

  it('tells the screen whether to offer the compose box, per person and per department', async () => {
    const may = async (token: string, department: string): Promise<boolean> =>
      ((await server.call(`/announcements/posted-by/${department}`, { token })).body.data as { mayPost: boolean }).mayPost

    expect(await may('t-hr-boss', 'hr')).toBe(true)
    expect(await may('t-hr-asst', 'hr')).toBe(true)
    // Senior enough, but this is not their department.
    expect(await may('t-acc', 'hr')).toBe(false)
    // The department's Full access applies regardless of the old rank threshold.
    expect(await may('t-hr-junior', 'hr')).toBe(true)
  })

  it('names the level the directory records, so a refusal can explain itself', async () => {
    const junior = await server.call('/announcements/posted-by/hr', { token: 't-hr-junior' })
    expect(junior.body.data).toMatchObject({ mayPost: true, yourLevel: 'Junior' })
  })

  it('does not show an outsider what a department announced to somebody else', async () => {
    // Legal was never in an audience. Opening HR's Announcement program must
    // not hand them HR's outbox — the audience is the whole point of it.
    const outsider = await server.call('/announcements/posted-by/hr', { token: 't-legal' })
    expect(outsider.status).toBe(200)
    expect((outsider.body.data as { announcements: unknown[] }).announcements).toEqual([])

    // Accounting was in one of them, and sees exactly that one.
    const addressed = await server.call('/announcements/posted-by/hr', { token: 't-acc' })
    expect((addressed.body.data as { announcements: { title: string }[] }).announcements.map((row) => row.title))
      .toEqual(['Songkran holiday'])
  })

  it('does not show members of the posting department a post addressed only elsewhere', async () => {
    const posted = await server.call('/announcements', {
      token: 't-hr-boss', method: 'POST',
      body: { title: 'Accounting only', body: 'Private to accounting', audience: ['accounting'] }
    })
    expect(posted.status).toBe(201)
    const colleague = await server.call('/announcements/posted-by/hr', { token: 't-hr-asst' })
    expect((colleague.body.data as { announcements: { title: string }[] }).announcements.map((row) => row.title))
      .not.toContain('Accounting only')
    const recipient = await server.call('/announcements/posted-by/hr', { token: 't-acc' })
    expect((recipient.body.data as { announcements: { title: string }[] }).announcements.map((row) => row.title))
      .toContain('Accounting only')
  })

  it('denies an unrecognized program before reading announcements', async () => {
    expect((await server.call('/announcements/posted-by/marketing', { token: 't-hr-boss' })).status).toBe(403)
  })
})

describe('scheduled announcements', () => {
  it('keeps a future post in its department archive and starts showing it at the scheduled time', async () => {
    const startsAt = new Date(Date.now() + 60 * 60_000).toISOString()
    const endsAt = new Date(Date.now() + 2 * 60 * 60_000).toISOString()
    const posted = await server.call('/announcements', {
      token: 't-hr-boss', method: 'POST',
      body: { title: 'Scheduled', body: 'Tomorrow soon', audience: ['accounting'], startsAt, endsAt }
    })
    expect(posted.status).toBe(201)
    expect(posted.body.data).toMatchObject({ startsAt: startsAt.slice(0, 19) + 'Z', endsAt: endsAt.slice(0, 19) + 'Z' })
    const own = await server.call('/announcements/posted-by/hr', { token: 't-hr-boss' })
    expect((own.body.data as { announcements: { title: string }[] }).announcements.map((item) => item.title)).toContain('Scheduled')
    const addressed = await server.call('/announcements/posted-by/hr', { token: 't-acc' })
    expect((addressed.body.data as { announcements: { title: string }[] }).announcements.map((item) => item.title)).not.toContain('Scheduled')
    const home = await server.call('/announcements/for-me', { token: 't-acc' })
    expect((home.body.data as { title: string }[]).map((item) => item.title)).not.toContain('Scheduled')
  })

  it('shows an all-department post to every department and returns the home queue oldest first', async () => {
    const startsAt = new Date(Date.now() - 60_000).toISOString()
    const endsAt = new Date(Date.now() + 60 * 60_000).toISOString()
    const posted = await server.call('/announcements', {
      token: 't-hr-boss', method: 'POST',
      body: { title: 'Company notice', body: 'For everyone', allDepartments: true, audience: [], startsAt, endsAt }
    })
    expect(posted.status).toBe(201)
    expect(posted.body.data).toMatchObject({ allDepartments: true, audience: [] })
    const legal = await server.call('/announcements/for-me', { token: 't-legal' })
    expect((legal.body.data as { title: string }[]).map((item) => item.title)).toContain('Company notice')
    const accounting = await server.call('/announcements/for-me', { token: 't-acc' })
    const titles = (accounting.body.data as { title: string }[]).map((item) => item.title)
    expect(titles.indexOf('Songkran holiday')).toBeLessThan(titles.indexOf('Company notice'))
  })

  it('rejects an empty, expired or longer-than-two-day display window', async () => {
    const start = new Date(Date.now() + 60 * 60_000)
    for (const end of [start, new Date(start.getTime() + 2 * 24 * 60 * 60_000 + 1000), new Date(Date.now() - 60_000)]) {
      const response = await server.call('/announcements', {
        token: 't-hr-boss', method: 'POST',
        body: { title: 'Invalid window', body: 'No', audience: ['hr'], startsAt: start.toISOString(), endsAt: end.toISOString() }
      })
      expect(response.status).toBe(400)
    }
  })
})
