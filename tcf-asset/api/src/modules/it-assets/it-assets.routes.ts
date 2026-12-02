import { Router } from 'express'
import { z } from 'zod'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { parse, pathId } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import * as service from './it-assets.service.ts'

const short = z.string().trim().max(160).default('')
export const attributes = z.object({
  brand: short, model: short, condition: z.enum(['NEW','GOOD','FAIR','DAMAGED']).default('GOOD'),
  purchaseDate: z.union([z.iso.date(),z.literal('')]).default(''), purchaseCost: z.number().min(0).max(999999999).nullable().default(null),
  supplier: short, invoice: short, warrantyUntil: z.union([z.iso.date(),z.literal('')]).default(''),
  location: short, cpu: short, ram: short, storage: short, os: short, hostname: short,
  hardwareUuid: z.string().trim().regex(/^$|^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i).default(''),
  ipAddress: z.union([z.ipv4(),z.ipv6(),z.literal('')]).default(''),
  macAddress: z.string().trim().regex(/^$|^(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/).default(''),
  notes: z.string().trim().max(2000).default('')
}).strict()
export const assetBody = z.object({
  name: z.string().trim().min(1).max(160), categoryId: z.number().int().positive(),
  assetTag: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_.-]{1,39}$/),
  serialNo: z.string().trim().max(100).default(''), attributes,
  warehouseId: z.number().int().positive(), rowVersion: z.number().int().min(0).optional()
}).strict()
const categoryBody = z.object({ name:z.string().trim().min(1).max(80),kind:z.enum(['COMPUTER','EQUIPMENT']),color:z.enum(['blue','violet','teal','amber','rose']),sortOrder:z.number().int().min(0).max(9999) }).strict()
export const actionBody = z.object({
  date:z.iso.date(),employeeId:z.number().int().positive().optional(),note:z.string().trim().max(2000).default(''),
  vendor:short,reference:short,cost:z.number().min(0).max(999999999).optional()
}).strict()
export type AssetInput = z.infer<typeof assetBody>
export type ActionInput = z.infer<typeof actionBody>
export function itAssetRoutes(db: Database): Router {
  const routes=Router(),base='/it-assets'
  routes.use(base,(_req,res,next)=>{res.setHeader('Cache-Control','no-store');next()})
  routes.get(base,async(req,res)=>sendData(res,await service.list(requestContext(db,req))))
  routes.get(`${base}/options`,async(req,res)=>sendData(res,await service.options(requestContext(db,req))))
  routes.post(`${base}/categories`,async(req,res)=>{sendData(res.status(201),await service.saveCategory(requestContext(db,req),null,parse(categoryBody,req.body)))})
  routes.put(`${base}/categories/:id`,async(req,res)=>sendData(res,await service.saveCategory(requestContext(db,req),pathId(req.params['id']),parse(categoryBody,req.body))))
  routes.delete(`${base}/categories/:id`,async(req,res)=>sendData(res,await service.removeCategory(requestContext(db,req),pathId(req.params['id']))))
  routes.post(base,async(req,res)=>sendData(res.status(201),await service.saveAsset(requestContext(db,req),null,parse(assetBody,req.body))))
  routes.get(`${base}/:id`,async(req,res)=>sendData(res,await service.detail(requestContext(db,req),pathId(req.params['id']))))
  routes.put(`${base}/:id`,async(req,res)=>sendData(res,await service.saveAsset(requestContext(db,req),pathId(req.params['id']),parse(assetBody,req.body))))
  for(const action of ['assign','return','repair','finish-repair'] as const) routes.post(`${base}/:id/${action}`,async(req,res)=>sendData(res,await service.act(requestContext(db,req),pathId(req.params['id']),action,parse(actionBody,req.body))))
  return routes
}
