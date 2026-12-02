import { describe, expect, it } from 'vitest'
import { DEPARTMENTS, type DepartmentId } from '../src/shared/departments'
import { ENCOURAGEMENTS, encouragementFor } from '../src/shared/encouragement'

/**
 * The line the workspace screen opens with.
 *
 * The customer supplied ten messages for each of the five departments and asked
 * for one at a time, changing when somebody signs in again. These check the two
 * halves of that: the catalogue is complete, and the choice is a function of the
 * sign-in rather than of the render.
 */
describe('encouragement', () => {
  it('has ten lines for every department in the catalogue', () => {
    for (const department of DEPARTMENTS) {
      expect(ENCOURAGEMENTS[department.id]).toHaveLength(10)
      for (const message of ENCOURAGEMENTS[department.id]) expect(message.trim()).not.toBe('')
    }
    expect(Object.keys(ENCOURAGEMENTS).sort()).toEqual(DEPARTMENTS.map((d) => d.id).sort())
  })

  it('gives the same line for the same sign-in, every time it is asked', () => {
    const seed = '2026-09-11T08:15:00.000Z'
    const first = encouragementFor(seed, null)
    for (let again = 0; again < 50; again += 1) {
      expect(encouragementFor(seed, null)).toEqual(first)
    }
  })

  it('takes the line from the department it is given', () => {
    for (const department of DEPARTMENTS) {
      const picked = encouragementFor('2026-09-11T08:15:00.000Z', department.id)
      expect(picked.department).toBe(department.id)
      expect(ENCOURAGEMENTS[department.id]).toContain(picked.message)
    }
  })

  it('draws from every department when it is not told one', () => {
    const seen = new Set<DepartmentId>()
    for (let minute = 0; minute < 400; minute += 1) {
      seen.add(encouragementFor(`2026-09-11T08:${String(minute % 60).padStart(2, '0')}:${minute}.000Z`, null).department)
    }
    expect(seen.size).toBe(DEPARTMENTS.length)
  })

  /*
   * The point of seeding rather than drawing: a different sign-in has to be able
   * to produce a different line. Consecutive timestamps differ only in their last
   * digits, which is exactly where a weak hash collapses.
   */
  it('spreads consecutive sign-ins across the whole set', () => {
    const lines = new Set<string>()
    for (let second = 0; second < 60; second += 1) {
      lines.add(encouragementFor(`2026-09-11T08:15:${String(second).padStart(2, '0')}.000Z`, null).message)
    }
    expect(lines.size).toBeGreaterThan(20)
  })

  it('always returns a line, even with nothing to go on', () => {
    expect(encouragementFor('', null).message.trim()).not.toBe('')
  })
})
