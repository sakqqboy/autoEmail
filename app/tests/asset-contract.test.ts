import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ASSET_API_URL, ASSET_ERROR_CODES, ASSET_VISITOR_SCREENS } from '../src/shared/asset'

/**
 * `shared/asset.ts` is a copy of the stores API's contract, and a copy is a
 * thing that drifts.
 *
 * It is a copy on purpose: `app/` is packaged on its own and must build with
 * no sibling folder beside it. So this reads the real `openapi.yaml` when it
 * is there — on this machine and on anyone's checkout of the whole project —
 * and checks the two still say the same thing. Where it is not there, it skips
 * rather than failing: the build must not depend on it.
 *
 * Read with a regular expression rather than a YAML parser so the app does not
 * take a dependency for one test. Both things it reads are plain lists.
 */
const OPENAPI = join(__dirname, '..', '..', 'tcf-asset', 'openapi.yaml')
// Normalised, because git on Windows checks the file out with CRLF and the
// same file on another machine has LF. That is not a difference in contract.
const contract = existsSync(OPENAPI) ? readFileSync(OPENAPI, 'utf8').replace(/\r\n/g, '\n') : null

describe.skipIf(!contract)('the stores contract', () => {
  it('has the same error codes as the API', () => {
    const block = /\n {4}ErrorCode:\n {6}type: string\n {6}enum:\n((?: {8}- \w+\n)+)/.exec(contract!)
    expect(block, 'ErrorCode enum not found in openapi.yaml').not.toBeNull()
    const codes = [...block![1]!.matchAll(/- (\w+)/g)].map((match) => match[1])
    expect([...ASSET_ERROR_CODES]).toEqual(codes)
  })

  it('points at the address the contract names for development', () => {
    expect(contract).toContain(ASSET_API_URL)
  })

  it('knows the two screens somebody from another department may open', () => {
    expect([...ASSET_VISITOR_SCREENS]).toEqual(['catalogue', 'requisitions'])
  })
})
