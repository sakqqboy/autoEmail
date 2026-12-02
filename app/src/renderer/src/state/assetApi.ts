import type {
  AssetDepartment,
  AssetRequest,
  AssetRoleAssignment,
  AssetRoleCode,
  AssetUserRef,
  AssetWarehouseRef
} from '@shared/asset'
import type { AppError } from '@shared/types'
import type { NetworkDevice, NetworkDeviceInput, NetworkIncident } from '@shared/networkMonitor'
import type { ItIssueBoard, ItIssueDetail, ItIssueInput, ItIssueUpdate } from '@shared/itIssues'
import { appControlPath, appControlModulePath, type AppControlChange, type AppControlState } from '@shared/appControl'
import type { DepartmentId } from '@shared/departments'
import type { ModuleId } from '@shared/departments'
import {
  configurationReminderPaths,
  type ConfigurationReminder,
  type DirectAdminConnectionResult,
  type DirectAdminCredentialInput,
  type DirectAdminCredentialStatus,
  type NewConfigurationReminder,
  type ThaiDataCredentialInput,
  type ThaiDataCredentialStatus,
  type ThaiDataRenewalAccountInput,
  type ThaiDataRenewalAccountStatus,
  type ThaiDataRenewalConfirmationInput,
  type ThaiDataRenewedResult,
  type ThaiDataRenewalResult
} from '@shared/configurationReminders'
import { announcementPaths, type Announcement, type AnnouncementBoard, type NewAnnouncement } from '@shared/announcements'
import { PRESENCE_CHANGED_EVENT, type PresenceStatus } from '@shared/presence'
import type { DepartmentMemberStatuses } from '@shared/departmentMembers'
import type { DailyLeaves } from '@shared/dailyLeaves'
import type { EmailPasswordCheck, EmailPasswordResetInput, EmailPasswordResetResult } from '@shared/emailPasswordReset'
import type { HomeData } from '@shared/homeData'
import type { ComputerUpdate } from '@shared/computerUpdates'
import type { ItAsset, ItAssetDetail, ItAssetOptions, ItAssetInput, ItAssetCategory, ItAssetAction, ItAssetActionInput } from '@shared/itAssets'
import {
  provisioningPaths,
  type CreatedMailboxDetails,
  type ComputerAvailability,
  type ComputerRequest,
  type CompletedComputerHandover,
  type NewProvisioningRequest,
  type NewStarter,
  type NotificationDraft,
  type ProvisionResult,
  type ProvisioningEmployee,
  type ProvisioningPreview,
  type ProviderMailboxList,
  type ProvisioningRequest,
  type ProvisioningServiceConnection,
  type ProvisioningSettings
} from '@shared/provisioning'

/**
 * The stores API, as the screens call it.
 *
 * One named function per thing a screen needs, over the single bridge in
 * `preload`. The path strings live here — in the renderer, where the screen
 * that needs them is — and the main process checks every one of them against
 * the list of calls TCF Connect is allowed to make before anything is sent.
 *
 * Every function answers `{ ok, value }` or `{ ok, error }` rather than
 * throwing. A screen that has to show the operator what went wrong should not
 * have to write a try/catch to find out.
 */
export type AssetResult<T> = { ok: true; value: T } | { ok: false; error: AppError }

async function send<T>(request: AssetRequest): Promise<AssetResult<T>> {
  return window.api.asset.request<T>(request)
}

export const saveAttendanceOvernight=(body:{employeeId:string;workDate:string;enabled:boolean;revision:number}):Promise<AssetResult<{revision:number}>>=>
  send({method:'PUT',path:'/workforce/attendance/overnight',body})
export const reviewAttendanceScan=(body:{employeeId:string;scannedAt:string;decision:import('@shared/attendance').AttendanceReviewDecision;revision:number}):Promise<AssetResult<{revision:number}>>=>
  send({method:'PUT',path:'/workforce/attendance/review',body})

export const appControls = (): Promise<AssetResult<AppControlState>> => send({ path: appControlPath })
export const setProgramGroup = (group: import('@shared/appControl').ProgramGroupChange): Promise<AssetResult<import('@shared/appControl').ProgramGroup>> =>
  send({ method: 'PUT', path: `/app-control/catalog/${group.moduleId}`, body: { scope: group.scope, ownerDepartment: group.ownerDepartment, revision: group.revision, ...(group.scope === 'department' && group.ownerAccess ? {ownerAccess:group.ownerAccess} : {}) } })
export const setDepartmentProgramAccess = (department: DepartmentId, moduleId: ModuleId, level: import('@shared/appControl').ProgramAccessLevel, revision: number): Promise<AssetResult<import('@shared/appControl').DepartmentProgramAccess>> =>
  send({ method: 'PUT', path: `/app-control/departments/${department}/${moduleId}`, body: { level, revision } })

export const itIssues = (query:{page:number;pageSize:number;q:string;status?:string}):Promise<AssetResult<ItIssueBoard>> => send({path:'/it-issues',query})
export const itIssue = (id:number,beforeEventId?:number):Promise<AssetResult<ItIssueDetail>> => send({path:`/it-issues/${id}`,...(beforeEventId?{query:{beforeEventId}}:{})})
export const createItIssue = (body:ItIssueInput):Promise<AssetResult<{id:number}>> => send({method:'POST',path:'/it-issues',body})
export const updateItIssue = (id:number,body:ItIssueUpdate):Promise<AssetResult<{id:number;rowVersion:number}>> => send({method:'PUT',path:`/it-issues/${id}`,body})
export const commentItIssue = (id:number,body:{requestId:string;body:string}):Promise<AssetResult<{id:number}>> => send({method:'POST',path:`/it-issues/${id}/comments`,body})

export const networkDevices = (section?:Exclude<import('@shared/networkServers').NetworkTab,'internet'>): Promise<AssetResult<NetworkDevice[]>> => send({ path:'/network-monitor',query:section?{section}:undefined })
export const networkStatusRows = (): Promise<AssetResult<import('@shared/networkMonitor').NetworkStatusRow[]>> => send({path:'/network-monitor',query:{section:'summary'}})
export const networkSection = (section:import('@shared/networkServers').NetworkTab,discovery=false):Promise<AssetResult<import('@shared/networkMonitor').NetworkLiveState>> =>
  send({path:'/network-monitor/live',query:{section,discovery}})
export const requestNetworkDiscovery = ():Promise<AssetResult<{queued:true}>> => send({method:'POST',path:'/network-monitor/discovery',body:{}})
export const networkIncidents = (): Promise<AssetResult<NetworkIncident[]>> => send({ path:'/network-monitor/incidents' })
export const saveNetworkDevice = (id:number|null,body:NetworkDeviceInput):Promise<AssetResult<{id:number}>> =>
  send({ method:id===null?'POST':'PUT',path:id===null?'/network-monitor/devices':`/network-monitor/devices/${id}`,body })
export const checkNetworkDevice = (id:number):Promise<AssetResult<import('@shared/networkMonitor').NetworkDeviceCheckResult>> => send({ method:'POST',path:`/network-monitor/devices/${id}/check`,body:{} })
export const acknowledgeNetworkIncident = (id:number,note:string):Promise<AssetResult<{acknowledged:boolean}>> =>
  send({ method:'POST',path:`/network-monitor/incidents/${id}/acknowledge`,body:{note} })

export const setAppControl = (moduleId: ModuleId, enabled: boolean): Promise<AssetResult<AppControlChange>> =>
  send({ method: 'PUT', path: appControlModulePath(moduleId), body: { enabled } })

// ── department announcements ──────────────────────────────────────────────
//
// The paths and the shapes are in `@shared/announcements`, not written out
// here, because the daily home reads the same endpoints as the Announcement
// program and neither should be the place the other copies from.

export const announcementsPostedBy = (department: DepartmentId): Promise<AssetResult<AnnouncementBoard>> =>
  send({ path: announcementPaths.postedBy(department) })

export const announcementsForMe = (): Promise<AssetResult<Announcement[]>> =>
  send({ path: announcementPaths.forMe })

export const postAnnouncement = (body: NewAnnouncement): Promise<AssetResult<Announcement>> =>
  send({ method: 'POST', path: announcementPaths.post, body })

// ── shared personal workspace ─────────────────────────────────────────────

export interface SharedHomeData {
  data: HomeData
  rowVersion: number
  updatedAt: string | null
}

export const sharedHome = (): Promise<AssetResult<SharedHomeData>> =>
  send({ path: '/workspace/home' })

export const saveSharedHome = (data: HomeData): Promise<AssetResult<SharedHomeData>> =>
  send({ method: 'PUT', path: '/workspace/home', body: data })

// —— IT configuration reminders ————————————————————————————————

export const configurationReminders = (): Promise<AssetResult<ConfigurationReminder[]>> =>
  send({ path: configurationReminderPaths.list })

export const configurationRemindersForMe = (): Promise<AssetResult<ConfigurationReminder[]>> =>
  send({ path: configurationReminderPaths.forMe })

export const createConfigurationReminder = (
  body: NewConfigurationReminder
): Promise<AssetResult<ConfigurationReminder>> =>
  send({ method: 'POST', path: configurationReminderPaths.list, body })

export const completeConfigurationReminder = (id: number): Promise<AssetResult<ConfigurationReminder>> =>
  send({ method: 'PATCH', path: configurationReminderPaths.reminder(id), body: { status: 'COMPLETED' } })

export const updateConfigurationReminder = (
  id: number,
  body: NewConfigurationReminder
): Promise<AssetResult<ConfigurationReminder>> =>
  send({ method: 'PUT', path: configurationReminderPaths.reminder(id), body })

export const directAdminCredential = (): Promise<AssetResult<DirectAdminCredentialStatus>> =>
  send({ path: configurationReminderPaths.directAdminCredential })

export const saveDirectAdminCredential = (
  body: DirectAdminCredentialInput
): Promise<AssetResult<DirectAdminCredentialStatus>> =>
  send({ method: 'PUT', path: configurationReminderPaths.directAdminCredential, body })

export const testDirectAdminCredential = (): Promise<AssetResult<DirectAdminConnectionResult>> =>
  send({ method: 'POST', path: configurationReminderPaths.testDirectAdminCredential })

export const thaiDataCredential = (): Promise<AssetResult<ThaiDataCredentialStatus>> =>
  send({ path: configurationReminderPaths.thaiDataCredential })

export const saveThaiDataCredential = (
  body: ThaiDataCredentialInput
): Promise<AssetResult<ThaiDataCredentialStatus>> =>
  send({ method: 'PUT', path: configurationReminderPaths.thaiDataCredential, body })

export const testThaiDataCredential = (): Promise<AssetResult<DirectAdminConnectionResult>> =>
  send({ method: 'POST', path: configurationReminderPaths.testThaiDataCredential })

export const thaiDataRenewalAccount = (): Promise<AssetResult<ThaiDataRenewalAccountStatus>> =>
  send({ path: configurationReminderPaths.thaiDataRenewalAccount })

export const saveThaiDataRenewalAccount = (
  body: ThaiDataRenewalAccountInput
): Promise<AssetResult<ThaiDataRenewalAccountStatus>> =>
  send({ method: 'PUT', path: configurationReminderPaths.thaiDataRenewalAccount, body })

export const renewThaiDataCredential = (): Promise<AssetResult<ThaiDataRenewalResult>> =>
  send({ method: 'POST', path: configurationReminderPaths.renewThaiDataCredential })

export const confirmThaiDataRenewal = (
  body: ThaiDataRenewalConfirmationInput
): Promise<AssetResult<ThaiDataRenewedResult>> =>
  send({ method: 'POST', path: configurationReminderPaths.confirmThaiDataRenewal, body })

// ── private chat ──────────────────────────────────────────────────────────

export interface ChatMessage {
  id: number
  body: string
  sentAt: string
  mine: boolean
}

export interface ChatConversation {
  person: {
    tcgUserId: string
    employeeCode: string | null
    displayName: string
    departmentCode: string | null
    departmentName: string | null
    presenceStatus: PresenceStatus
  }
  messages: ChatMessage[]
}

export const chatWith = (tcgUserId: string, afterId = 0): Promise<AssetResult<ChatConversation>> =>
  send({ path: `/chat/with/${encodeURIComponent(tcgUserId)}`, query: afterId > 0 ? { afterId } : undefined })

export const sendChatMessage = (tcgUserId: string, body: string): Promise<AssetResult<ChatMessage>> =>
  send({ method: 'POST', path: `/chat/with/${encodeURIComponent(tcgUserId)}`, body: { body } })

/** One row of the home screen's chat list. */
export interface ChatSummary {
  tcgUserId: string
  displayName: string
  employeeCode: string | null
  departmentCode: string | null
  departmentName: string | null
  lastMessage: string
  lastSentAt: string
  lastIncomingId?: number | null
  lastIncomingMessage?: string | null
  lastWasMine: boolean
  unread: number
  presenceStatus: PresenceStatus
}

export const chatConversations = (): Promise<AssetResult<ChatSummary[]>> =>
  send({ path: '/chat/conversations' })

/**
 * The number on the chat icon. `people` is what it shows — the customer asked
 * for how many *people* are waiting, which is not how many messages are.
 */
export const chatUnread = (): Promise<AssetResult<{ people: number; messages: number }>> =>
  send({ path: '/chat/unread' })

export const chatPresence = (): Promise<AssetResult<{ status: PresenceStatus;preference:PresenceStatus }>> =>
  send({ path: '/chat/presence' })

export const setChatPresence = async (status: PresenceStatus): Promise<AssetResult<{ status: PresenceStatus;preference:PresenceStatus }>> => {
  const result = await send<{ status: PresenceStatus;preference:PresenceStatus }>({ method: 'PUT', path: '/chat/presence', body: { status } })
  if (result.ok) window.dispatchEvent(new Event(PRESENCE_CHANGED_EVENT))
  return result
}

export const departmentMemberStatuses = (): Promise<AssetResult<DepartmentMemberStatuses>> =>
  send({ path: '/workforce/member-status' })

export const dailyLeaves = (): Promise<AssetResult<DailyLeaves>> => send({ path: '/workforce/leaves' })

export const checkEmailPasswordProvider = (address: string): Promise<AssetResult<EmailPasswordCheck>> =>
  send({ method: 'POST', path: '/email-password-reset/check', body: { address } })
export const resetEmailPassword = (input: EmailPasswordResetInput): Promise<AssetResult<EmailPasswordResetResult>> =>
  send({ method: 'POST', path: '/email-password-reset/reset', body: input })

/** Opening a conversation is reading it; there is no button for this. */
export const markChatRead = (tcgUserId: string, throughId?: number): Promise<AssetResult<{ lastReadMessageId: number }>> =>
  send({ method: 'POST', path: `/chat/with/${encodeURIComponent(tcgUserId)}/read`, body: throughId === undefined ? {} : { throughId } })

// ── what the master-data screens work with ────────────────────────────────

export interface AssetCategory {
  id: number
  code: string
  name: string
  parentId: number | null
  isActive: boolean
}

export interface AssetUnit {
  id: number
  code: string
  name: string
  isActive: boolean
}

export interface AssetWarehouse {
  id: number
  code: string
  name: string
  department: { id: number; code: string; nameEn: string }
  isActive: boolean
}

export interface AssetLocation {
  id: number
  warehouseId: number
  code: string
  name: string
  sortOrder: number
  isActive: boolean
}

export interface AssetItem {
  id: number
  code: string
  nameEn: string | null
  nameTh: string | null
  category: AssetCategory
  baseUnit: { id: number; code: string; name: string }
  itemType: 'CONSUMABLE' | 'ASSET'
  isShareable: boolean
  spec: string | null
  remark: string | null
  isActive: boolean
  units: { unit: { id: number; code: string; name: string }; factorToBase: number }[]
  barcodes: { barcode: string; unitId: number }[]
  stock?: { warehouseId: number; onHand: number; reorderPoint: number; belowReorderPoint: boolean }
  createdAt: string
  updatedAt: string
}

export interface AssetPerson {
  id: number
  tcgUserId: string
  employeeCode: string | null
  displayName: string
  department: { id: number; code: string; nameEn: string } | null
  departmentSource: 'DIRECTORY' | 'MANUAL' | null
  tcgDepartment: string | null
  isActive: boolean
  lastLoginAt: string | null
  lastSeenInDirectoryAt: string | null
  roles: AssetRoleAssignment[]
}

export interface AssetSettings {
  requisition: { internalRequiresApproval: boolean; requesterDepartmentApproval: boolean }
  count: { defaultMode: 'FREEZE' | 'SNAPSHOT'; blindByDefault: boolean }
  pagination: { defaultPageSize: number; maxPageSize: number }
}

export interface AssetAlias {
  id: number
  alias: string
  department: { id: number; code: string; nameEn: string }
}

export interface DirectoryRefresh {
  received: number
  inserted: number
  updated: number
  deactivated: number
  unresolvedDepartments: { name: string | null; people: number }[]
}

// ── organization ──────────────────────────────────────────────────────────

export const departments = (): Promise<AssetResult<AssetDepartment[]>> => send({ path: '/departments' })

export const warehouses = (query: { departmentId?: number; isActive?: boolean } = {}): Promise<AssetResult<AssetWarehouse[]>> =>
  send({ path: '/warehouses', query })

export const createWarehouse = (body: { code: string; name: string; departmentId: number }): Promise<AssetResult<AssetWarehouse>> =>
  send({ method: 'POST', path: '/warehouses', body })

export const updateWarehouse = (id: number, body: { name?: string; isActive?: boolean }): Promise<AssetResult<AssetWarehouse>> =>
  send({ method: 'PATCH', path: `/warehouses/${id}`, body })

export const locations = (warehouseId: number): Promise<AssetResult<AssetLocation[]>> =>
  send({ path: `/warehouses/${warehouseId}/locations` })

export const createLocation = (
  warehouseId: number,
  body: { code: string; name: string; sortOrder?: number }
): Promise<AssetResult<AssetLocation>> => send({ method: 'POST', path: `/warehouses/${warehouseId}/locations`, body })

export const updateLocation = (
  id: number,
  body: { name?: string; sortOrder?: number; isActive?: boolean }
): Promise<AssetResult<AssetLocation>> => send({ method: 'PATCH', path: `/locations/${id}`, body })

export const aliases = (): Promise<AssetResult<AssetAlias[]>> => send({ path: '/department-aliases' })

export const createAlias = (body: { alias: string; departmentId: number }): Promise<AssetResult<AssetAlias>> =>
  send({ method: 'POST', path: '/department-aliases', body })

export const deleteAlias = (id: number): Promise<AssetResult<void>> =>
  send({ method: 'DELETE', path: `/department-aliases/${id}` })

// ── catalogue ─────────────────────────────────────────────────────────────

export const categories = (): Promise<AssetResult<AssetCategory[]>> => send({ path: '/item-categories' })

export const createCategory = (body: { code: string; name: string; parentId?: number }): Promise<AssetResult<AssetCategory>> =>
  send({ method: 'POST', path: '/item-categories', body })

export const updateCategory = (
  id: number,
  body: { name?: string; parentId?: number | null; isActive?: boolean }
): Promise<AssetResult<AssetCategory>> => send({ method: 'PATCH', path: `/item-categories/${id}`, body })

export const deleteCategory = (id: number): Promise<AssetResult<void>> =>
  send({ method: 'DELETE', path: `/item-categories/${id}` })

export const units = (): Promise<AssetResult<AssetUnit[]>> => send({ path: '/units' })

export const createUnit = (body: { code: string; name: string }): Promise<AssetResult<AssetUnit>> =>
  send({ method: 'POST', path: '/units', body })

export const updateUnit = (id: number, body: { name?: string; isActive?: boolean }): Promise<AssetResult<AssetUnit>> =>
  send({ method: 'PATCH', path: `/units/${id}`, body })

export const deleteUnit = (id: number): Promise<AssetResult<void>> => send({ method: 'DELETE', path: `/units/${id}` })

export interface ItemQuery {
  [key: string]: string | number | boolean | undefined
  q?: string
  categoryId?: number
  warehouseId?: number
  itemType?: 'CONSUMABLE' | 'ASSET'
  isActive?: boolean
  page?: number
  pageSize?: number
  sort?: string
}

export const items = (query: ItemQuery = {}): Promise<AssetResult<AssetItem[]>> => send({ path: '/items', query })

export const createItem = (body: {
  code: string
  nameEn?: string
  nameTh?: string
  categoryId: number
  baseUnitId: number
  itemType: 'CONSUMABLE' | 'ASSET'
  isShareable?: boolean
  spec?: string
  units?: { unitId: number; factorToBase: number }[]
}): Promise<AssetResult<AssetItem>> => send({ method: 'POST', path: '/items', body })

export const updateItem = (
  id: number,
  body: {
    nameEn?: string | null
    nameTh?: string | null
    categoryId?: number
    isShareable?: boolean
    spec?: string | null
    remark?: string | null
    isActive?: boolean
  }
): Promise<AssetResult<AssetItem>> => send({ method: 'PATCH', path: `/items/${id}`, body })

export const replaceItemUnits = (
  id: number,
  units: { unitId: number; factorToBase: number }[]
): Promise<AssetResult<AssetItem>> => send({ method: 'PUT', path: `/items/${id}/units`, body: { units } })

export const addBarcode = (id: number, body: { barcode: string; unitId: number }): Promise<AssetResult<AssetItem>> =>
  send({ method: 'POST', path: `/items/${id}/barcodes`, body })

export const removeBarcode = (id: number, barcode: string): Promise<AssetResult<void>> =>
  send({ method: 'DELETE', path: `/items/${id}/barcodes/${encodeURIComponent(barcode)}` })

export interface AssetWarehouseSetting {
  itemId: number
  warehouse: AssetWarehouseRef
  reorderPoint: number
  maxQty: number | null
  defaultLocation: { id: number; code: string; name: string } | null
}

export const warehouseSettings = (itemId: number): Promise<AssetResult<AssetWarehouseSetting[]>> =>
  send({ path: `/items/${itemId}/warehouse-settings` })

export const putWarehouseSetting = (
  itemId: number,
  warehouseId: number,
  body: { reorderPoint: number; maxQty?: number | null; defaultLocationId?: number | null }
): Promise<AssetResult<AssetWarehouseSetting>> =>
  send({ method: 'PUT', path: `/items/${itemId}/warehouse-settings/${warehouseId}`, body })

// ── people, roles and settings ────────────────────────────────────────────

export const people = (query: { q?: string; departmentId?: number; withoutDepartment?: boolean; pageSize?: number } = {}): Promise<
  AssetResult<AssetPerson[]>
> => send({ path: '/users', query: { pageSize: 200, ...query } })

export const setPersonDepartment = (id: number, manualDepartmentId: number | null): Promise<AssetResult<AssetPerson>> =>
  send({ method: 'PATCH', path: `/users/${id}`, body: { manualDepartmentId } })

export const grantRole = (body: {
  userId: number
  role: Exclude<AssetRoleCode, 'STAFF'>
  departmentId?: number
  warehouseId?: number
}): Promise<AssetResult<AssetRoleAssignment>> => send({ method: 'POST', path: '/role-assignments', body })

export const revokeRole = (id: number): Promise<AssetResult<void>> =>
  send({ method: 'DELETE', path: `/role-assignments/${id}` })

export const unresolvedDepartments = (): Promise<AssetResult<{ name: string | null; people: number }[]>> =>
  send({ path: '/directory/unresolved' })

export const refreshDirectory = (): Promise<AssetResult<DirectoryRefresh>> =>
  send({ method: 'POST', path: '/directory/refresh' })

export const settings = (): Promise<AssetResult<AssetSettings>> => send({ path: '/settings' })

export const updateSettings = (body: {
  requisition?: Partial<AssetSettings['requisition']>
  count?: Partial<AssetSettings['count']>
  pagination?: Partial<AssetSettings['pagination']>
}): Promise<AssetResult<AssetSettings>> => send({ method: 'PATCH', path: '/settings', body })

// ── stock (Phase 7) ───────────────────────────────────────────────────────

export interface AssetBalance {
  item: { id: number; code: string; nameEn: string | null; nameTh: string | null; itemType: 'CONSUMABLE' | 'ASSET'; baseUnit: { id: number; code: string; name: string } }
  category: AssetCategory
  warehouse: AssetWarehouseRef
  location: { id: number; code: string; name: string } | null
  qty: number
  reorderPoint: number | null
  belowReorderPoint: boolean
}

export interface AssetLedgerEntry {
  id: number
  entryAt: string
  postingDate: string
  item: AssetBalance['item']
  warehouse: AssetWarehouseRef
  location: { id: number; code: string; name: string }
  qtyChange: number
  balanceAfter: number
  movementType: 'RECEIPT' | 'ISSUE' | 'TRANSFER_OUT' | 'TRANSFER_IN' | 'RETURN' | 'ADJUST_IN' | 'ADJUST_OUT' | 'SCRAP'
  document: { id: number; docNo: string; docType: AssetDocType }
  createdBy: AssetUserRef
  reversalOfId: number | null
}

export type AssetDocType = 'RECEIVE' | 'ISSUE' | 'TRANSFER' | 'RETURN' | 'ADJUST' | 'SCRAP'
export type AssetDocStatus = 'DRAFT' | 'WAITING_APPROVAL' | 'APPROVED' | 'IN_TRANSIT' | 'POSTED' | 'CANCELLED'

export interface AssetDocumentSummary {
  id: number
  docNo: string
  docType: AssetDocType
  status: AssetDocStatus
  warehouse: AssetWarehouseRef
  toWarehouse: AssetWarehouseRef | null
  postingDate: string | null
  reasonCode: string | null
  lineCount: number
  createdBy: AssetUserRef
  createdAt: string
  postedAt: string | null
  rowVersion: number
}

export interface AssetDocument extends AssetDocumentSummary {
  remark: string | null
  cancelReason: string | null
  reversalOf: { id: number; docNo: string } | null
  reversedBy: { id: number; docNo: string } | null
  lines: {
    id: number
    lineNo: number
    item: AssetBalance['item']
    unit: { id: number; code: string; name: string }
    qty: number
    qtyBase: number
    location: { id: number; code: string; name: string }
    adjustSign: number | null
    assetUnits: { id: number; assetTag: string; serialNo: string | null; status: string }[]
  }[]
}

export interface AssetDashboard {
  warehouse: AssetWarehouseRef | null
  stock: { itemCount: number; lowStockCount: number; outOfStockCount: number } | null
  requisitions: { mineOpen: number; toApprove: number; toIssue: number }
  currentCount: { id: number; docNo: string; status: string; period: string } | null
  incomingTransfers: number
}

export const balances = (query: {
  warehouseId: number
  q?: string
  categoryId?: number
  belowReorderPoint?: boolean
  includeZero?: boolean
  pageSize?: number
  sort?: string
}): Promise<AssetResult<AssetBalance[]>> => send({ path: '/stock/balances', query: { pageSize: 100, ...query } })

export const ledger = (query: {
  warehouseId: number
  itemId?: number
  pageSize?: number
}): Promise<AssetResult<AssetLedgerEntry[]>> => send({ path: '/stock/ledger', query: { pageSize: 50, ...query } })

export const itemLedger = (itemId: number, warehouseId: number): Promise<AssetResult<AssetLedgerEntry[]>> =>
  send({ path: `/items/${itemId}/ledger`, query: { warehouseId, pageSize: 50 } })

export const dashboard = (warehouseId?: number): Promise<AssetResult<AssetDashboard>> =>
  send({ path: '/dashboard', query: { warehouseId } })

export const documents = (query: {
  warehouseId?: number
  type?: AssetDocType
  status?: AssetDocStatus
  incoming?: boolean
  pageSize?: number
}): Promise<AssetResult<AssetDocumentSummary[]>> => send({ path: '/stock-documents', query: { pageSize: 50, ...query } })

export const document = (id: number): Promise<AssetResult<AssetDocument>> => send({ path: `/stock-documents/${id}` })

export interface DocumentLineInput {
  itemId: number
  unitId?: number
  qty: number
  locationId?: number
  adjustSign?: -1 | 1
  assetUnitIds?: number[]
}

export const createDocument = (body: {
  docType: AssetDocType
  warehouseId: number
  toWarehouseId?: number
  refDocumentId?: number
  reasonCode?: string
  remark?: string
  lines: DocumentLineInput[]
}): Promise<AssetResult<AssetDocument>> => send({ method: 'POST', path: '/stock-documents', body })

/**
 * The four actions below move stock, so each carries its own key: the same
 * action sent twice — a slow network, a double click — lands once.
 */
const actionKey = (): string =>
  (globalThis.crypto?.randomUUID?.() ?? `key-${Date.now()}-${Math.random().toString(36).slice(2)}`)

export const postDocument = (
  id: number,
  body: { rowVersion: number; postingDate?: string; newAssetUnits?: { lineId: number; units: { assetTag: string; serialNo?: string }[] }[] },
  key = actionKey()
): Promise<AssetResult<AssetDocument>> =>
  send({ method: 'POST', path: `/stock-documents/${id}/post`, body, idempotencyKey: key })

export const confirmReceipt = (
  id: number,
  body: { rowVersion: number },
  key = actionKey()
): Promise<AssetResult<AssetDocument>> =>
  send({ method: 'POST', path: `/stock-documents/${id}/confirm-receipt`, body, idempotencyKey: key })

export const submitDocument = (id: number, rowVersion: number): Promise<AssetResult<AssetDocument>> =>
  send({ method: 'POST', path: `/stock-documents/${id}/submit`, body: { rowVersion } })

export const approveDocument = (id: number, rowVersion: number): Promise<AssetResult<AssetDocument>> =>
  send({ method: 'POST', path: `/stock-documents/${id}/approve`, body: { rowVersion } })

export const cancelDocument = (id: number, rowVersion: number, reason: string): Promise<AssetResult<AssetDocument>> =>
  send({ method: 'POST', path: `/stock-documents/${id}/cancel`, body: { rowVersion, reason } })

export const reverseDocument = (id: number, reason: string): Promise<AssetResult<AssetDocument>> =>
  send({ method: 'POST', path: `/stock-documents/${id}/reverse`, body: { reason } })

// ── requisitions (Phase 8) ────────────────────────────────────────────────

export type AssetRequisitionStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'APPROVED_BY_REQUESTER_DEPT'
  | 'APPROVED'
  | 'PARTIALLY_ISSUED'
  | 'ISSUED'
  | 'RECEIVED'
  | 'REJECTED'
  | 'CANCELLED'

export interface AssetCatalogEntry {
  item: AssetBalance['item']
  category: AssetCategory
  warehouse: AssetWarehouseRef
  available: number
  units: { unit: { id: number; code: string; name: string }; factorToBase: number }[]
}

export interface AssetRequisitionSummary {
  id: number
  docNo: string
  status: AssetRequisitionStatus
  requester: AssetUserRef
  requesterDepartment: { id: number; code: string; nameEn: string }
  sourceWarehouse: AssetWarehouseRef
  isCrossDepartment: boolean
  needByDate: string | null
  purpose: string
  lineCount: number
  createdAt: string
  rowVersion: number
}

export interface AssetRequisition extends AssetRequisitionSummary {
  waitingFor: 'REQUESTER' | 'REQUESTER_DEPARTMENT_HEAD' | 'OWNER_DEPARTMENT_HEAD' | 'STOCK_KEEPER' | null
  rejectionReason: string | null
  cancelReason: string | null
  shortCloseReason: string | null
  lines: {
    id: number
    lineNo: number
    item: AssetBalance['item']
    unit: { id: number; code: string; name: string }
    qtyRequested: number
    qtyApproved: number | null
    qtyIssued: number
    qtyOutstanding: number
    available: number
    remark: string | null
  }[]
  approvals: {
    id: number
    stepNo: number
    step: 'REQUESTER_DEPARTMENT' | 'OWNER_DEPARTMENT'
    approver: AssetUserRef
    action: 'APPROVE' | 'REJECT'
    comment: string | null
    actedAt: string
  }[]
  issues: { id: number; docNo: string; docType: AssetDocType }[]
}

export const catalog = (query: { warehouseId: number; q?: string; pageSize?: number }): Promise<AssetResult<AssetCatalogEntry[]>> =>
  send({ path: '/catalog', query: { pageSize: 100, ...query } })

export const requisitions = (query: {
  scope?: 'mine' | 'to-approve' | 'to-issue' | 'all'
  status?: AssetRequisitionStatus
  warehouseId?: number
  pageSize?: number
}): Promise<AssetResult<AssetRequisitionSummary[]>> => send({ path: '/requisitions', query: { pageSize: 50, ...query } })

export const requisition = (id: number): Promise<AssetResult<AssetRequisition>> => send({ path: `/requisitions/${id}` })

export const createRequisition = (body: {
  sourceWarehouseId: number
  needByDate?: string
  purpose: string
  lines: { itemId: number; unitId?: number; qtyRequested: number }[]
}): Promise<AssetResult<AssetRequisition>> => send({ method: 'POST', path: '/requisitions', body })

export const submitRequisition = (id: number, rowVersion: number): Promise<AssetResult<AssetRequisition>> =>
  send({ method: 'POST', path: `/requisitions/${id}/submit`, body: { rowVersion } })

export const approveRequisition = (
  id: number,
  body: { rowVersion: number; lines?: { lineId: number; qtyApproved: number }[]; comment?: string }
): Promise<AssetResult<AssetRequisition>> => send({ method: 'POST', path: `/requisitions/${id}/approve`, body })

export const rejectRequisition = (id: number, rowVersion: number, reason: string): Promise<AssetResult<AssetRequisition>> =>
  send({ method: 'POST', path: `/requisitions/${id}/reject`, body: { rowVersion, reason } })

export const cancelRequisition = (id: number, rowVersion: number, reason: string): Promise<AssetResult<AssetRequisition>> =>
  send({ method: 'POST', path: `/requisitions/${id}/cancel`, body: { rowVersion, reason } })

export const issueRequisition = (
  id: number,
  body: { rowVersion: number; lines: { lineId: number; qtyIssued: number }[] },
  key = actionKey()
): Promise<AssetResult<AssetRequisition>> =>
  send({ method: 'POST', path: `/requisitions/${id}/issue`, body, idempotencyKey: key })

export const confirmRequisitionReceipt = (id: number, rowVersion: number): Promise<AssetResult<AssetRequisition>> =>
  send({ method: 'POST', path: `/requisitions/${id}/confirm-receipt`, body: { rowVersion } })

// ── monthly counts (Phase 9) ─────────────────────────────────────────────

export type AssetCountStatus = 'OPEN' | 'COUNTING' | 'REVIEW' | 'ADJUSTED' | 'CLOSED' | 'CANCELLED'
export type AssetCountMode = 'FREEZE' | 'SNAPSHOT'
export type AssetCountReason = 'DAMAGED' | 'LOST' | 'EXPIRED' | 'DATA_ERROR' | 'COUNT_VARIANCE' | 'OTHER'

export interface AssetCountProgress {
  lines: number
  counted: number
  withVariance: number | null
  needsRecount: number
}

export interface AssetCount {
  id: number
  docNo: string
  warehouse: AssetWarehouseRef
  periodYear: number
  periodMonth: number
  mode: AssetCountMode
  isBlind: boolean
  status: AssetCountStatus
  snapshotAt: string
  openedBy: AssetUserRef
  startedAt?: string | null
  submittedBy?: AssetUserRef | null
  submittedAt?: string | null
  approvedBy?: AssetUserRef | null
  approvedAt?: string | null
  adjustmentDocument?: { id: number; docNo: string; docType: AssetDocType } | null
  closedBy?: AssetUserRef | null
  closedAt?: string | null
  cancelledBy?: AssetUserRef | null
  cancelledAt?: string | null
  cancelReason?: string | null
  progress: AssetCountProgress
  accuracyRate: number | null
  rowVersion: number
}

export interface AssetCountEntry {
  id?: number
  recountNo: number
  countedQty: number
  countedBy: AssetUserRef
  countedAt: string
  note: string | null
}

export interface AssetCountLine {
  id: number
  item: AssetBalance['item']
  location: { id: number; code: string; name: string }
  systemQty: number | null
  movementQty: number | null
  expectedQty: number | null
  countedQty: number | null
  varianceQty: number | null
  recountNo: number | null
  needsRecount: boolean
  reasonCode: AssetCountReason | null
  note: string | null
  countedBy: AssetUserRef | null
  countedAt: string | null
  assetUnits: { id: number; assetTag: string; serialNo: string | null }[]
  entries?: AssetCountEntry[]
}

export const counts = (query: {
  warehouseId?: number
  status?: AssetCountStatus
  periodYear?: number
  pageSize?: number
} = {}): Promise<AssetResult<AssetCount[]>> => send({ path: '/count-sessions', query: { pageSize: 100, ...query } })

export const count = (id: number): Promise<AssetResult<AssetCount>> => send({ path: `/count-sessions/${id}` })

export const countLines = (
  id: number,
  query: { filter?: 'all' | 'uncounted' | 'variance' | 'recount'; withEntries?: boolean; pageSize?: number } = {}
): Promise<AssetResult<AssetCountLine[]>> =>
  send({ path: `/count-sessions/${id}/lines`, query: { pageSize: 500, ...query } })

export const openCount = (body: {
  warehouseId: number
  periodYear: number
  periodMonth: number
  mode?: AssetCountMode
  isBlind?: boolean
  includeZeroBalances?: boolean
}): Promise<AssetResult<AssetCount>> => send({ method: 'POST', path: '/count-sessions', body })

export const startCount = (id: number, rowVersion: number): Promise<AssetResult<AssetCount>> =>
  send({ method: 'POST', path: `/count-sessions/${id}/start`, body: { rowVersion } })

export const recordCountLines = (
  id: number,
  lines: { lineId: number; countedQty?: number; reasonCode?: AssetCountReason | null; note?: string | null }[]
): Promise<AssetResult<AssetCount>> => send({ method: 'PUT', path: `/count-sessions/${id}/lines`, body: { lines } })

export const submitCount = (id: number, rowVersion: number): Promise<AssetResult<AssetCount>> =>
  send({ method: 'POST', path: `/count-sessions/${id}/submit`, body: { rowVersion } })

export const recountCount = (id: number, rowVersion: number, lineIds: number[]): Promise<AssetResult<AssetCount>> =>
  send({ method: 'POST', path: `/count-sessions/${id}/recount`, body: { rowVersion, lineIds } })

export const approveCount = (
  id: number,
  body: {
    rowVersion: number
    comment?: string
    assets?: { lineId: number; newAssetUnits?: { assetTag: string; serialNo?: string }[]; missingAssetUnitIds?: number[] }[]
  },
  key = actionKey()
): Promise<AssetResult<AssetCount>> =>
  send({ method: 'POST', path: `/count-sessions/${id}/approve`, body, idempotencyKey: key })

export const closeCount = (id: number, rowVersion: number): Promise<AssetResult<AssetCount>> =>
  send({ method: 'POST', path: `/count-sessions/${id}/close`, body: { rowVersion } })

export const cancelCount = (id: number, rowVersion: number, reason: string): Promise<AssetResult<AssetCount>> =>
  send({ method: 'POST', path: `/count-sessions/${id}/cancel`, body: { rowVersion, reason } })

// ── reports (Phase 10) ───────────────────────────────────────────────────

export type AssetReportName = 'stock-card' | 'movement' | 'balance' | 'low-stock' | 'count-accuracy' | 'cross-department'
export type AssetReportFormat = 'xlsx' | 'csv' | 'pdf'
export type AssetReportQuery = Record<string, string | number | boolean | undefined>

export interface AssetStockCard {
  item: AssetBalance['item']
  warehouse: AssetWarehouseRef
  from: string | null
  to: string | null
  openingBalance: number
  closingBalance: number
  entries: AssetLedgerEntry[]
}

export interface AssetCountAccuracyRow {
  session: { id: number; docNo: string; docType: string }
  warehouse: AssetWarehouseRef
  period: string
  linesTotal: number
  linesMatched: number
  accuracyRate: number
  closedAt: string
}

export interface AssetCrossDepartmentRow {
  requisition: { id: number; docNo: string; docType: string }
  status: AssetRequisitionStatus
  requesterDepartment: AssetDepartment
  ownerDepartment: AssetDepartment
  item: AssetBalance['item']
  unit: { id: number; code: string; name: string }
  qtyRequested: number
  qtyApproved: number | null
  qtyIssued: number
  approvedBy: AssetUserRef | null
  approvedAt: string | null
}

export const report = <T>(name: AssetReportName, query: AssetReportQuery): Promise<AssetResult<T>> => {
  const paged = name === 'movement' || name === 'balance' || name === 'cross-department'
  return send({ path: `/reports/${name}`, query: { ...query, format: 'json', ...(paged ? { pageSize: 200 } : {}) } })
}

export const exportReport = (
  name: AssetReportName,
  format: AssetReportFormat,
  query: AssetReportQuery
): Promise<AssetResult<{ canceled: true } | { canceled: false; path: string }>> =>
  window.api.asset.export({ path: `/reports/${name}`, query, format, suggestedName: name })

// ── Email for New Employee ────────────────────────────────────────────────
//
// The paths and the shapes are in `@shared/provisioning`. Provider credentials
// are resolved by the API from IT's encrypted Configuration Reminders records;
// HR's renderer never receives or submits them.

export const provisioningSettings = (): Promise<AssetResult<ProvisioningSettings>> =>
  send({ path: provisioningPaths.settings })

export const newStartersToday = (): Promise<AssetResult<NewStarter[]>> =>
  send({ path: provisioningPaths.newStartersToday })

export const provisioningEmployees = (q: string): Promise<AssetResult<ProvisioningEmployee[]>> =>
  send({ path: provisioningPaths.employees, query: { q } })

export const provisioningRequests = (query: {
  page?: number
  outstanding?: boolean
  mine?: boolean
  status?: string
  pageSize?: number
}): Promise<AssetResult<ProvisioningRequest[]>> =>
  send({
    path: provisioningPaths.requests,
    query: {
      ...(query.outstanding ? { outstanding: 'true' } : {}),
      ...(query.mine ? { mine: 'true' } : {}),
      ...(query.status ? { status: query.status } : {}),
      pageSize: query.pageSize ?? 50,
      page: query.page ?? 1
    }
  })

export const provisioningRequest = (id: number): Promise<AssetResult<ProvisioningRequest>> =>
  send({ path: provisioningPaths.request(id) })

export const createProvisioningRequest = (body: NewProvisioningRequest): Promise<AssetResult<ProvisioningRequest>> =>
  send({ method: 'POST', path: provisioningPaths.requests, body })

export const updateProvisioningRequest = (
  id: number,
  body: NewProvisioningRequest
): Promise<AssetResult<ProvisioningRequest>> =>
  send({ method: 'PATCH', path: provisioningPaths.request(id), body })

export const updateCreatedMailboxDetails = (
  requestId: number, itemId: number, body: CreatedMailboxDetails
): Promise<AssetResult<ProvisioningRequest>> =>
  send({ method: 'PATCH', path: provisioningPaths.details(requestId, itemId), body })

export const previewProvisioningRequest = (id: number): Promise<AssetResult<ProvisioningPreview>> =>
  send({ method: 'POST', path: provisioningPaths.preview(id), body: {} })

export const submitProvisioningRequest = (id: number): Promise<AssetResult<ProvisioningRequest>> =>
  send({ method: 'POST', path: provisioningPaths.submit(id), body: {} })

export const cancelProvisioningRequest = (id: number, reason?: string): Promise<AssetResult<ProvisioningRequest>> =>
  send({ method: 'POST', path: provisioningPaths.cancel(id), body: reason ? { reason } : {} })

export const rejectProvisioningRequest = (id: number, reason: string): Promise<AssetResult<ProvisioningRequest>> =>
  send({ method: 'POST', path: provisioningPaths.reject(id), body: { reason } })

/** The run. Its answer carries the one-time passwords, once. */
export const provisionRequest = (id: number, note?: string): Promise<AssetResult<ProvisionResult>> =>
  send({ method: 'POST', path: provisioningPaths.provision(id), body: note ? { note } : {} })

export const provisioningNotification = (id: number): Promise<AssetResult<NotificationDraft>> =>
  send({ path: provisioningPaths.notification(id) })

export const provisioningServiceConnection = (
  serviceId: string
): Promise<AssetResult<ProvisioningServiceConnection>> =>
  send({ method: 'POST', path: provisioningPaths.connection(serviceId), body: {} })

export const providerMailboxes = (
  serviceId: string
): Promise<AssetResult<ProviderMailboxList>> =>
  send({ method: 'POST', path: provisioningPaths.mailboxes(serviceId), body: {} })

export const computerAvailability = (): Promise<AssetResult<ComputerAvailability>> =>
  send({ path: provisioningPaths.computerAvailability })

export const setComputerStock = (onHand: number): Promise<AssetResult<ComputerAvailability>> =>
  send({ method: 'PUT', path: provisioningPaths.computerStock, body: { onHand } })

export const computerRequests = (): Promise<AssetResult<ComputerRequest[]>> =>
  send({ path: provisioningPaths.computerRequests })

export const completedComputerHandovers = (): Promise<AssetResult<CompletedComputerHandover[]>> =>
  send({ path: provisioningPaths.completedComputerHandovers })

export const computerUpdates = (revision: string): Promise<AssetResult<ComputerUpdate>> =>
  send({ path: '/email-provisioning/computers/updates', query: { revision } })

export const handleComputerRequest = (
  id: number, action: 'pick' | 'ready' | 'fulfill' | 'unable', reason?: string
): Promise<AssetResult<ComputerRequest>> =>
  send({ method: 'POST', path: provisioningPaths.computerRequestAction(id, action), body: action === 'unable' ? { reason } : {} })

export interface ChatUpdate {
  revision: string
  conversations: ChatSummary[]
  unread: { people: number; messages: number }
}
export const chatUpdates = (revision: string): Promise<AssetResult<ChatUpdate>> => send({ path: '/chat/updates', query: { revision } })

export const itAssets = ():Promise<AssetResult<ItAsset[]>> => send({path:'/it-assets'})
export const itAssetOptions = ():Promise<AssetResult<ItAssetOptions>> => send({path:'/it-assets/options'})
export const itAssetDetail = (id:number):Promise<AssetResult<ItAssetDetail>> => send({path:`/it-assets/${id}`})
export const saveItAsset = (id:number|null,body:ItAssetInput):Promise<AssetResult<ItAssetDetail>> => send({method:id===null?'POST':'PUT',path:id===null?'/it-assets':`/it-assets/${id}`,body})
export const itAssetAction = (id:number,action:ItAssetAction,body:ItAssetActionInput):Promise<AssetResult<ItAssetDetail>> => send({method:'POST',path:`/it-assets/${id}/${action}`,body})
export const saveItAssetCategory = (id:number|null,body:Omit<ItAssetCategory,'id'>):Promise<AssetResult<{id:number}>> => send({method:id===null?'POST':'PUT',path:id===null?'/it-assets/categories':`/it-assets/categories/${id}`,body})
export const deleteItAssetCategory = (id:number):Promise<AssetResult<{deleted:boolean}>> => send({method:'DELETE',path:`/it-assets/categories/${id}`})
