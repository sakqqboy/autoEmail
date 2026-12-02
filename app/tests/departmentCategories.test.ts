import { beforeEach, describe, expect, it } from 'vitest'
import {
  MAX_CATEGORIES,
  CATEGORY_NAME_MAX,
  addCategory,
  assignTool,
  canAddCategory,
  defaultCategoryState,
  readDepartmentCategories,
  removeCategory,
  renameCategory,
  saveDepartmentCategories,
  toolsInCategory,
  uncategorizedTools,
  type CategoryStore,
  type DepartmentCategoryState
} from '../src/shared/departmentCategories'

/**
 * How a department page groups its tools. The store is a plain `Map`, never a
 * stubbed global — the module takes its storage as an argument for exactly that
 * reason, the same as `homeData`.
 */
describe('department tool categories', () => {
  let cells: Map<string, string>
  let store: CategoryStore

  beforeEach(() => {
    cells = new Map()
    store = { getItem: (key) => cells.get(key) ?? null, setItem: (key, value) => void cells.set(key, value) }
  })

  describe('seed', () => {
    it('gives IT the three named categories with the signature builder in Email', () => {
      const state = defaultCategoryState('it', ['email-signature'])
      expect(state.categories.map((c) => c.name)).toEqual(['Email', 'Printer', 'Internet & Wifi'])
      expect(state.assignments).toEqual({ 'email-signature': 'email' })
      expect(toolsInCategory(state, 'email', ['email-signature'])).toEqual(['email-signature'])
      expect(toolsInCategory(state, 'printer', ['email-signature'])).toEqual([])
    })

    it('gives every other department one General bucket holding all its tools', () => {
      const state = defaultCategoryState('hr', ['a', 'b', 'c'])
      expect(state.categories).toEqual([{ id: 'general', name: 'General' }])
      expect(toolsInCategory(state, 'general', ['a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
      expect(uncategorizedTools(state, ['a', 'b', 'c'])).toEqual([])
    })
  })

  describe('read and save', () => {
    it('returns the seed for a department nobody has touched', () => {
      expect(readDepartmentCategories(store, 'u1', 'it', ['email-signature']).categories).toHaveLength(3)
    })

    it('a saved arrangement comes back, and an empty one is kept rather than reseeded', () => {
      const emptied: DepartmentCategoryState = { categories: [], assignments: {} }
      expect(saveDepartmentCategories(store, 'u1', 'it', emptied)).toBe(true)
      const back = readDepartmentCategories(store, 'u1', 'it', ['email-signature'])
      expect(back.categories).toEqual([])
      expect(uncategorizedTools(back, ['email-signature'])).toEqual(['email-signature'])
    })

    it('keeps departments and users apart', () => {
      saveDepartmentCategories(store, 'u1', 'it', { categories: [{ id: 'x', name: 'Mine' }], assignments: {} })
      // hr for the same user is still its seed
      expect(readDepartmentCategories(store, 'u1', 'hr', ['t']).categories[0].name).toBe('General')
      // it for another user is still its seed
      expect(readDepartmentCategories(store, 'u2', 'it', ['email-signature']).categories).toHaveLength(3)
    })

    it('reports failure without throwing when storage refuses', () => {
      const broken: CategoryStore = {
        getItem: () => { throw new Error('blocked') },
        setItem: () => { throw new Error('blocked') }
      }
      expect(saveDepartmentCategories(broken, 'u1', 'it', { categories: [], assignments: {} })).toBe(false)
      // A getter that throws falls back to the seed, never crashes.
      expect(readDepartmentCategories(broken, 'u1', 'it', ['email-signature']).categories).toHaveLength(3)
    })
  })

  describe('reconciliation on read', () => {
    it('drops assignments to a removed tool or a deleted category, and caps at six', () => {
      cells.set('tcf-connect:department-categories:v1:u1', JSON.stringify({
        it: {
          categories: [
            { id: 'email', name: 'Email' },
            { id: 'email', name: 'Duplicate id ignored' },
            { id: 7, name: 'not a string id' },
            ...Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, name: `C${i}` }))
          ],
          assignments: { 'email-signature': 'email', 'gone-tool': 'email', 'kept': 'deleted-cat' }
        }
      }))
      const state = readDepartmentCategories(store, 'u1', 'it', ['email-signature', 'kept'])
      expect(state.categories).toHaveLength(MAX_CATEGORIES)
      expect(state.categories[0]).toEqual({ id: 'email', name: 'Email' })
      expect(state.assignments).toEqual({ 'email-signature': 'email' }) // gone-tool + deleted-cat dropped
    })
  })

  describe('edits', () => {
    const base = (): DepartmentCategoryState => defaultCategoryState('it', ['email-signature'])

    it('renames, refusing an empty name and capping the length', () => {
      const renamed = renameCategory(base(), 'email', '  Mail  ')
      expect(renamed.categories.find((c) => c.id === 'email')!.name).toBe('Mail')
      expect(renameCategory(base(), 'email', '   ').categories[0].name).toBe('Email')
      expect(renameCategory(base(), 'email', 'x'.repeat(50)).categories[0].name).toHaveLength(CATEGORY_NAME_MAX)
    })

    it('adds up to six and no further', () => {
      let state = base() // three
      state = addCategory(state, 'Four')
      state = addCategory(state, 'Five')
      state = addCategory(state, 'Six')
      expect(state.categories).toHaveLength(6)
      expect(canAddCategory(state)).toBe(false)
      const full = addCategory(state, 'Seven')
      expect(full.categories).toHaveLength(6) // unchanged
      expect(addCategory(base(), '   ').categories.at(-1)!.name).toBe('New category')
    })

    it('removing a category leaves its tools uncategorized, not deleted', () => {
      const state = removeCategory(base(), 'email')
      expect(state.categories.map((c) => c.id)).toEqual(['printer', 'wifi'])
      expect(uncategorizedTools(state, ['email-signature'])).toEqual(['email-signature'])
    })

    it('moves a tool between categories and to uncategorized', () => {
      let state = base()
      state = assignTool(state, 'email-signature', 'printer')
      expect(toolsInCategory(state, 'printer', ['email-signature'])).toEqual(['email-signature'])
      expect(toolsInCategory(state, 'email', ['email-signature'])).toEqual([])
      state = assignTool(state, 'email-signature', null)
      expect(uncategorizedTools(state, ['email-signature'])).toEqual(['email-signature'])
      // Assigning to a category that does not exist is the same as uncategorizing.
      state = assignTool(base(), 'email-signature', 'nope')
      expect(uncategorizedTools(state, ['email-signature'])).toEqual(['email-signature'])
    })
  })

  it('a new tool added in code lands in Uncategorized until it is placed', () => {
    saveDepartmentCategories(store, 'u1', 'it', defaultCategoryState('it', ['email-signature']))
    const state = readDepartmentCategories(store, 'u1', 'it', ['email-signature', 'brand-new'])
    expect(uncategorizedTools(state, ['email-signature', 'brand-new'])).toEqual(['brand-new'])
  })
})
