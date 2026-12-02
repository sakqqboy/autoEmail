/**
 * The API contract checks itself.
 *
 * `redocly lint` proves openapi.yaml is well-formed, but not that the examples
 * in it are true. These tests validate every example — on schemas, request
 * bodies, responses and parameters — against the schema it illustrates, and
 * check the contract's own promises: every operation named and tagged, every
 * stock-moving action idempotent, every document-changing action versioned,
 * and every database error code mapped. When the API is built (Phase 5 on),
 * its real responses will be checked against the same schemas.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Ajv2020 } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'

type Json = Record<string, any>

const SPEC_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'openapi.yaml')
const spec = parse(readFileSync(SPEC_PATH, 'utf8')) as Json

const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: true })
;(addFormats as unknown as (a: Ajv2020) => void)(ajv)
// Numbers are `format: int64` in places; Ajv does not know that format by name.
ajv.addFormat('int64', { type: 'number', validate: (n: number) => Number.isSafeInteger(n) })
ajv.addSchema(spec, 'openapi')

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const

function resolve<T = Json>(node: Json): T {
  let current = node
  while (current && typeof current.$ref === 'string') {
    current = current.$ref.slice(2).split('/').reduce((value: Json, key: string) => value[key], spec)
  }
  return current as T
}

function check(schema: Json, value: unknown): string[] {
  const validate = ajv.compile(rebase(schema))
  return validate(value) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message}`)
}

/** Point local refs at the registered document so a fragment compiles on its own. */
function rebase(schema: Json): Json {
  return JSON.parse(JSON.stringify(schema).replace(/"#\/components\//g, '"openapi#/components/'))
}

interface Example { where: string; schema: Json; value: unknown }

function examplesOf(): Example[] {
  const found: Example[] = []
  for (const [name, schema] of Object.entries<Json>(spec.components.schemas)) {
    for (const [index, value] of (schema.examples ?? []).entries()) {
      found.push({ where: `schema ${name} example ${index}`, schema: { $ref: `#/components/schemas/${name}` }, value })
    }
  }
  const fromContent = (where: string, content: Json | undefined): void => {
    for (const [type, media] of Object.entries<Json>(content ?? {})) {
      if (!type.includes('json') || !media.schema) continue
      if ('example' in media) found.push({ where: `${where} ${type}`, schema: media.schema, value: media.example })
      for (const [key, example] of Object.entries<Json>(media.examples ?? {})) {
        found.push({ where: `${where} ${type} "${key}"`, schema: media.schema, value: resolve(example).value })
      }
    }
  }
  for (const [path, item] of Object.entries<Json>(spec.paths)) {
    for (const method of METHODS) {
      const op = item[method]
      if (!op) continue
      const where = `${method.toUpperCase()} ${path}`
      if (op.requestBody) fromContent(`${where} request`, resolve(op.requestBody).content)
      for (const [status, response] of Object.entries<Json>(op.responses)) {
        fromContent(`${where} ${status}`, resolve(response).content)
      }
      for (const parameter of [...(item.parameters ?? []), ...(op.parameters ?? [])].map((p: Json) => resolve(p))) {
        if ('example' in parameter) found.push({ where: `${where} parameter ${parameter.name}`, schema: parameter.schema, value: parameter.example })
      }
    }
  }
  for (const [name, response] of Object.entries<Json>(spec.components.responses)) {
    fromContent(`response ${name}`, response.content)
  }
  return found
}

function operations(): { path: string; method: string; op: Json; parameters: Json[] }[] {
  return Object.entries<Json>(spec.paths).flatMap(([path, item]) =>
    METHODS.filter((m) => item[m]).map((method) => ({
      path, method, op: item[method],
      parameters: [...(item.parameters ?? []), ...(item[method].parameters ?? [])].map((p: Json) => resolve(p))
    })))
}

describe('openapi.yaml', () => {
  const examples = examplesOf()

  it('has examples to check', () => {
    expect(examples.length).toBeGreaterThan(80)
  })

  it('catches an example that does not fit (the checker itself works)', () => {
    const item = { $ref: '#/components/schemas/Item' }
    const good = spec.components.schemas.Item.examples[0]
    expect(check(item, good)).toEqual([])
    expect(check(item, { ...good, id: 'not-a-number' })).not.toEqual([])
    expect(check(item, { ...good, itemType: 'FURNITURE' })).not.toEqual([])
    const { code: _dropped, ...withoutCode } = good
    expect(check(item, withoutCode)).not.toEqual([])
    expect(check({ $ref: '#/components/schemas/DocNo' }, 'REQ-2026-1')).not.toEqual([])
    expect(check({ $ref: '#/components/schemas/StockDocumentCreate' }, { docType: 'TRANSFER', warehouseId: 3, lines: [{ itemId: 1, qty: 1 }] }))
      .not.toEqual([]) // a transfer without toWarehouseId
  })

  it.each(examples.map((e) => [e.where, e] as const))('example is valid: %s', (_where, example) => {
    expect(check(example.schema, example.value)).toEqual([])
  })

  it('names and tags every operation, each name once', () => {
    const ops = operations()
    const ids = ops.map(({ op }) => op.operationId)
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ops.filter(({ op }) => !op.tags?.length)).toEqual([])
  })

  it('makes every action that moves stock idempotent (spec 11.1)', () => {
    const movesStock = [
      'postStockDocument', 'confirmTransferReceipt', 'issueRequisition', 'approveCount'
    ]
    for (const { op, parameters } of operations().filter(({ op }) => movesStock.includes(op.operationId))) {
      expect(parameters.some((p) => p.name === 'Idempotency-Key' && p.required), op.operationId).toBe(true)
    }
  })

  it('asks every change to a document for the version it read (spec 11.1)', () => {
    const versioned = operations().filter(({ path, method }) =>
      /^\/(stock-documents|requisitions|count-sessions)\/\{id\}(\/(submit|approve|reject|post|cancel|confirm-receipt|issue|close-short|start|recount|close))?$/.test(path)
      && (method === 'post' || method === 'patch'))
    expect(versioned.length).toBeGreaterThan(15)
    for (const { op } of versioned) {
      const body = resolve(op.requestBody.content['application/json'].schema)
      const required = [body, ...(body.allOf ?? []).map((s: Json) => resolve(s))].flatMap((s: Json) => s.required ?? [])
      expect(required, op.operationId).toContain('rowVersion')
    }
  })

  it('offers no sign-in of its own (deviation S2)', () => {
    expect(Object.keys(spec.paths).filter((p) => /^\/auth\/(login|refresh|logout)/.test(p))).toEqual([])
  })

  it('covers every endpoint of spec 11.4, less the three auth ones', () => {
    const required = [
      'GET /auth/me', 'GET /health', 'GET /version',
      'GET /departments', 'GET /warehouses', 'GET /warehouses/{id}/locations',
      'GET /item-categories', 'POST /item-categories', 'PATCH /item-categories/{id}', 'DELETE /item-categories/{id}',
      'GET /units', 'POST /units', 'PATCH /units/{id}', 'DELETE /units/{id}',
      'GET /items', 'POST /items', 'PATCH /items/{id}', 'GET /items/{id}', 'GET /items/{id}/stock', 'GET /items/{id}/ledger',
      'GET /stock/balances', 'GET /stock/ledger',
      'POST /stock-documents', 'GET /stock-documents', 'GET /stock-documents/{id}', 'PATCH /stock-documents/{id}',
      ...['submit', 'approve', 'reject', 'post', 'cancel', 'reverse', 'confirm-receipt'].map((a) => `POST /stock-documents/{id}/${a}`),
      'POST /requisitions', 'GET /requisitions', 'GET /requisitions/{id}', 'PATCH /requisitions/{id}',
      ...['submit', 'approve', 'reject', 'issue', 'confirm-receipt', 'cancel'].map((a) => `POST /requisitions/{id}/${a}`),
      'POST /count-sessions', 'GET /count-sessions', 'GET /count-sessions/{id}', 'GET /count-sessions/{id}/sheet',
      'PUT /count-sessions/{id}/lines', 'GET /count-sessions/{id}/variance-report',
      ...['start', 'recount', 'submit', 'approve', 'close'].map((a) => `POST /count-sessions/{id}/${a}`),
      ...['stock-card', 'movement', 'balance', 'low-stock', 'count-accuracy', 'cross-department'].map((r) => `GET /reports/${r}`),
      'GET /users', 'PATCH /users/{id}', 'GET /audit-logs', 'GET /settings', 'PATCH /settings',
      'GET /notifications', 'POST /notifications/{id}/read'
    ]
    const present = new Set(operations().map(({ path, method }) => `${method.toUpperCase()} ${path}`))
    expect(required.filter((r) => !present.has(r))).toEqual([])
  })

  it('has an API error code for every SQLSTATE the database raises', () => {
    const codes: string[] = spec.components.schemas.ErrorCode.enum
    for (const code of ['INSUFFICIENT_STOCK', 'PERIOD_LOCKED', 'WAREHOUSE_FROZEN', 'COUNT_VARIANCE_UNRESOLVED', 'CONFLICT', 'VALIDATION_ERROR', 'INTERNAL_ERROR']) {
      expect(codes).toContain(code)
    }
  })
})
