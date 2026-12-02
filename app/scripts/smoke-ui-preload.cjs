const COMPUTER_DEMO = process.env.SMOKE_COMPUTER_DEMO === '1' ? Array.from({ length: 10 }, (_, index) => ({
  id: index + 1, employeeName: `[DEMO ${String(index + 1).padStart(2, '0')}] ${['Narin Sample', 'Pimchanok Sample', 'Kittipong Sample', 'Siriporn Sample', 'Thanawat Sample', 'Waranya Sample', 'Pakin Sample', 'Nattaya Sample', 'Supakorn Sample', 'Arisa Sample'][index]}`,
  emailAddress: `computer.demo${String(index + 1).padStart(2, '0')}@example.invalid`, initialPassword: index === 9 ? null : `DemoOnly!2026-${String(index + 1).padStart(2, '0')}`,
  phone: `00000000${String(index + 1).padStart(2, '0')}`, department: ['Accounting', 'HR', 'IT', 'Legal', 'M & A'][index % 5],
  birthDate: index === 0 ? '2000-02-29' : `${1990 + index}-${String(index + 1).padStart(2, '0')}-15`,
  status: 'REQUESTED', requestedAt: '2026-10-19T05:00:00Z', pickedBy: null, pickedAt: null, handledAt: null,
  failureReason: null, canPick: true, canResolve: false
})) : null
let COMPUTER_DEMO_STOCK = 13
let COMPUTER_DEMO_OFFLINE = false
const COMPUTER_DEMO_HR = process.env.SMOKE_COMPUTER_HR === '1'
const COMPUTER_NATIVE_NOTICES = []
let COMPUTER_NATIVE_OPEN
const SMOKE_CHAT_ROWS = [
        { tcgUserId: 'u-preamrutai', displayName: 'Preamrutai Jeensorn', employeeCode: 'TH1068', departmentCode: 'HR', departmentName: 'Human Resources', presenceStatus: 'online', lastMessage: 'Could you please check the attendance report?', lastSentAt: new Date(Date.now() - 120000).toISOString(), lastWasMine: false, unread: 2 },
        { tcgUserId: 'u-surasak', displayName: 'Surasak Nakngam', employeeCode: 'TH5002', departmentCode: 'IT', departmentName: 'Information Technology', presenceStatus: 'busy', lastMessage: 'The account is ready now.', lastSentAt: new Date(Date.now() - 3600000).toISOString(), lastWasMine: true, unread: 0 },
        { tcgUserId: 'u-somchai', displayName: 'Somchai Jaidee', employeeCode: 'TH1240', departmentCode: 'ACC', departmentName: 'Accounting', presenceStatus: 'offline', lastMessage: 'Thank you.', lastSentAt: new Date(Date.now() - 86400000).toISOString(), lastWasMine: false, unread: 0 }
      ]
let SMOKE_CHAT_STEP = 0
let SMOKE_CHAT_READ_REVISION = 0
const IT_ASSET_CATEGORIES = [{id:1,name:'Computers',kind:'COMPUTER',color:'blue',sortOrder:0},{id:2,name:'IT equipment',kind:'EQUIPMENT',color:'violet',sortOrder:1}]
const IT_ASSET_EMPLOYEES = [{id:1,name:'Narin Sample',code:'DEMO-01',department:'Accounting'},{id:2,name:'Pimchanok Sample',code:'DEMO-02',department:'Human Resources'}]
const IT_ASSETS = [
  ['ThinkPad T14 Gen 5','Lenovo','T14 Gen 5',1,'ISSUED',45900],['MacBook Air 13','Apple','M3 / 16 GB',1,'IN_STOCK',42900],
  ['Dell Latitude 5450','Dell','Latitude 5450',1,'REPAIR',38900],['UltraSharp 27 Monitor','Dell','U2724D',2,'IN_STOCK',14900],
  ['MX Keys Keyboard','Logitech','MX Keys S',2,'ISSUED',3990],['ThinkPad E14','Lenovo','E14 Gen 6',1,'IN_STOCK',28900]
].map(([name,brand,model,categoryId,status,cost],index)=>({
 id:index+1,name,assetTag:`IT-${categoryId===1?'NB':'EQ'}-${String(index+1).padStart(4,'0')}`,serialNo:`DEMO-SN-${index+1}`,categoryId,status,warehouseId:3,warehouse:'IT Store',rowVersion:1,repairCount:index===2?1:0,
 attributes:{brand,model,condition:'GOOD',purchaseDate:'2026-08-01',purchaseCost:cost,supplier:'Demo Technology',invoice:'INV-DEMO-2026',warrantyUntil:'2029-08-01',location:status==='ISSUED'?'Bangkok · Floor 12':'IT · Cabinet A',cpu:'Intel Core Ultra 5',ram:'16 GB',storage:'512 GB SSD',os:'Windows 11 Pro',hostname:`TCF-DEMO-${index+1}`,ipAddress:'',macAddress:'',notes:'Demo record for visual review only.'},
 holder:status==='ISSUED'?{id:index+1,employeeId:1,name:'Narin Sample',code:'DEMO-01',department:'Accounting',since:'2026-09-01'}:null,
 assignments:status==='ISSUED'?[{id:1,name:'Narin Sample',code:'DEMO-01',department:'Accounting',startDate:'2026-09-01',endDate:null,note:'Laptop and charger handed over.',returnNote:null}]:[],
 repairs:index===2?[{id:1,issue:'Display flickers intermittently',vendor:'Demo Service Centre',reference:'RMA-DEMO-003',startDate:'2026-10-12',endDate:null,resolution:null,cost:null}]:[]
}))
IT_ASSETS[0].maintenance=[{id:1,kind:'CLEANUP',reason:'PERFORMANCE',note:'Fixture slow computer',date:'2026-11-11',operator:'IT fixture',status:'PREPARED',operation:'clean',employee:null,result:'',createdAt:'2026-11-11T01:00:00Z',before:{attributes:{ram:'16 GB'}},after:{attributes:{ram:'32 GB'}}}]
function itAssetFixture(path,method,body){
 const ok=value=>({ok:true,value:JSON.parse(JSON.stringify(value))})
 if(path==='/it-assets/options')return ok({categories:IT_ASSET_CATEGORIES.sort((a,b)=>a.sortOrder-b.sortOrder),employees:IT_ASSET_EMPLOYEES,warehouses:[{id:3,name:'IT Store'}],canManage:true})
 if(path==='/it-assets'&&method==='GET')return ok(IT_ASSETS)
 if(path.includes('/categories')){
  const id=Number(path.split('/').pop()),index=IT_ASSET_CATEGORIES.findIndex(c=>c.id===id)
  if(method==='DELETE'){if(IT_ASSETS.some(a=>a.categoryId===id))return {ok:false,error:{message:'Move assets to another category before deleting this category.'}};IT_ASSET_CATEGORIES.splice(index,1);return ok({deleted:true})}
  if(method==='POST'){const category={...body,id:Math.max(...IT_ASSET_CATEGORIES.map(c=>c.id))+1};IT_ASSET_CATEGORIES.push(category);return ok(category)}
  Object.assign(IT_ASSET_CATEGORIES[index],body);return ok({id})
 }
 if(path==='/it-assets'&&method==='POST'){const row={...body,id:IT_ASSETS.length+1,status:'IN_STOCK',warehouse:'IT Store',rowVersion:1,repairCount:0,holder:null,assignments:[],repairs:[]};IT_ASSETS.push(row);return ok(row)}
 const id=Number(path.split('/')[2]),row=IT_ASSETS.find(a=>a.id===id),action=path.split('/')[3]
 if(method==='GET')return ok(row)
 if(method==='PUT'){Object.assign(row,body);row.rowVersion++;return ok(row)}
 if(action==='assign'){const person=IT_ASSET_EMPLOYEES.find(p=>p.id===body.employeeId);row.holder={...person,id:1,employeeId:person.id,since:body.date};row.status='ISSUED';row.assignments.unshift({...person,id:Date.now(),startDate:body.date,endDate:null,note:body.note,returnNote:null})}
 if(action==='return'){row.assignments.find(a=>!a.endDate).endDate=body.date;row.holder=null;row.status='IN_STOCK'}
 if(action==='repair'){row.repairs.unshift({id:Date.now(),issue:body.note,vendor:body.vendor,reference:body.reference,startDate:body.date,endDate:null,resolution:null,cost:null});row.status='REPAIR';row.repairCount++}
 if(action==='finish-repair'){Object.assign(row.repairs.find(r=>!r.endDate),{endDate:body.date,resolution:body.note,cost:body.cost});row.status='IN_STOCK'}
 row.rowVersion++;return ok(row)
}
/**
 * A stand-in for the real preload, used only by `smoke-ui.cjs`.
 *
 * It exposes the same `window.api` surface but answers from a fixed dataset,
 * so the screens can be rendered and screenshotted without a native file
 * dialog and without putting real employee data into a test artefact. The
 * shape of the data mirrors the real file exactly, trailing spaces and all.
 */
const { contextBridge, ipcRenderer } = require('electron')
if (process.env.SMOKE_NOTIFICATION_BADGES === '1') localStorage.setItem('tcf-connect:interface-sound', 'off')
if (COMPUTER_DEMO) {
  for (const employee of ['TH2065', 'TH1065']) localStorage.setItem(`tcf-connect:sound-preferences:${employee}`, JSON.stringify({ choices: { request: 7 } }))
  contextBridge.exposeInMainWorld('desktopBackground', {
    notifyComputers: async ids => { COMPUTER_NATIVE_NOTICES.push(...ids) },
    onOpenComputers: listener => { COMPUTER_NATIVE_OPEN = listener; return () => { COMPUTER_NATIVE_OPEN = undefined } }
  })
}
if (COMPUTER_DEMO) contextBridge.exposeInMainWorld('computerSmoke', {
  pickRemote(id) {
    const row = COMPUTER_DEMO.find(row => row.id === id)
    row.pickedBy = { id: 2, displayName: 'Another IT Employee' }; row.canPick = false; row.canResolve = false
  },
  arrive() {
    COMPUTER_DEMO.push({ ...COMPUTER_DEMO[0], id: 11, employeeName: 'New Arrival Sample', status: 'REQUESTED', pickedBy: null, canPick: true, canResolve: false })
  },
  offline(value) { COMPUTER_DEMO_OFFLINE = value },
  ready(id) { const row = COMPUTER_DEMO.find(row => row.id === id); row.status = 'READY'; row.pickedBy = { id: 2, displayName: 'Another IT Employee' }; row.readyAt = new Date().toISOString() },
  complete(id) { COMPUTER_DEMO.find(row => row.id === id).status = 'FULFILLED' },
  nativeNotices() { return COMPUTER_NATIVE_NOTICES },
  openNative() { COMPUTER_NATIVE_OPEN?.() }
})

const FOLDER = process.env.SMOKE_PDF_FOLDER || 'D:\HR\Attendance\2026-07'

const DOC_FOLDER = process.env.SMOKE_DOC_FOLDER || FOLDER
const DOC_COUNT = Number(process.env.SMOKE_DOC_COUNT || '9')

const ROWS = [
  ['TH1065', 'Piyatida Kalaboot', 'or_piyatida@example-tcf.com'],
  ['TH1068', 'Preamrutai Jeensorn', 'jpreamrutai@example-tcf.com'],
  ['TH5002', 'Surasak Nakngam', 'ssurasak@example-tcf.com'],
  ['TH1180', 'Quazi Ehsan Hossain', 'hquazi@example-tcf.com'],
  ['TH1203', 'Wipawadee Lar-on', 'lwipawadee@example-tcf.com'],
  ['MM144', 'Thandar Aung', 'athandar@example-tcf.com'],
  ['TH2065', 'Nutnicha Apayang', 'nnutnicah@example-tcf.com'],
  ['TH1240', 'Somchai Jaidee', 'jsomchai@example-tcf.com'],
  ['TH1301', 'Kanya Srisuk', 'skanya@example-tcf.com'],
  ['TH1400', 'Absent Person', 'pabsent@example-tcf.com']
]

// Which of the seven the screenshot is signed in as. The department page shows
// internal programs only to members, so a shot of IT's own page has to be taken
// as the one IT person in the set.
const VIEWER_IT = process.env.SMOKE_VIEWER === 'it'
let SMOKE_PRESENCE = 'online'
const rankedHome = process.env.SMOKE_HOME_RANKED === '1'
const lastUsedAt = '2026-11-01T08:00:00.000Z'
let workspaceHome = {
  data: { favorites: [], programUsage: rankedHome ? {
    'it-issue-report': { count: 99, lastUsedAt },
    'attendance-mail-sender': { count: 12, lastUsedAt },
    'time-attendance': { count: 7, lastUsedAt },
    'employee-directory': { count: 5, lastUsedAt }
  } : {}, drafts: [], tasks: [] },
  rowVersion: rankedHome ? 1 : 0,
  updatedAt: rankedHome ? lastUsedAt : null
}
let SMOKE_COMPUTER_PICKED = false
let SMOKE_COMPUTER_UNABLE = false
const SMOKE_DISABLED_PROGRAMS = new Set()
const SMOKE_ENABLED_PROGRAMS = new Set()
const ACCESS_DEPARTMENTS = ['accounting','audit','hr','it','legal','ma']
const ACCESS_PROGRAMS = ['attendance-mail-sender','time-attendance','document-mail-sender','email-signature','employee-directory','it-issue-report','configuration-reminders','network-monitor','new-employee-email','new-employee-computers','reset-email-password',...ACCESS_DEPARTMENTS.flatMap(d=>d==='audit'?['announcement-audit']:['asset-'+d,'announcement-'+d])]
ACCESS_PROGRAMS.push('pc-setup')
const ACCESS_MATRIX = ACCESS_DEPARTMENTS.flatMap(department=>ACCESS_PROGRAMS.map(moduleId=>({department,moduleId,level:moduleId==='pc-setup' && department!=='it' ? 'none' : 'manage',revision:1})))
const GROUPS_FIXTURE = process.env.SMOKE_APP_GROUPS === '1'
const PROGRAM_CATALOG = [...ACCESS_PROGRAMS,'app-control'].map(moduleId=>({moduleId,
  ownerDepartment:moduleId.startsWith('asset-')?moduleId.slice(6):moduleId.startsWith('announcement-')?moduleId.slice(13):['attendance-mail-sender','time-attendance','document-mail-sender','employee-directory','new-employee-email'].includes(moduleId)?'hr':'it',
  scope:['document-mail-sender','employee-directory','it-issue-report','asset-accounting','asset-hr','asset-legal','asset-ma'].includes(moduleId)?'public':'department',revision:1}))
if(GROUPS_FIXTURE) for(const row of ACCESS_MATRIX) {
  const group=PROGRAM_CATALOG.find(g=>g.moduleId===row.moduleId)
  row.level=group.ownerDepartment===row.department||group.scope==='public'&&(['it-issue-report'].includes(row.moduleId)||row.moduleId.startsWith('asset-')||row.department==='it')?'manage':'none'
}


const DIRECTORY = ROWS.slice(0, 7).map(([employeeCode, fullName, email], index) => {
  const [firstName, ...last] = fullName.split(' ')
  const isIt = index === 6
  const peopleOperations = index < 3
  const position = index === 0
    ? { code: 'HR-MGR', name: 'HR Manager' }
    : index === 1 || index === 3
      ? { code: 'HR-SR', name: 'Senior HR Officer' }
      : isIt
        ? { code: 'IT-OFF', name: 'IT Officer' }
        : { code: 'HR-OFF', name: 'HR Officer' }
  return {
    id: `employee-${index}`, externalId: (VIEWER_IT ? isIt : index === 0) ? 'smoke-user' : `external-${index}`,
    employeeCode, fullName, firstName, lastName: last.join(' '), nickname: null, email,
    status: ['Present', 'Late', 'Leave', 'Present', 'Present', 'Late'][index],
    employmentStatus: 'Permanent', organizationUnitId: isIt ? 'unit-it' : peopleOperations ? 'unit-people-operations' : 'unit-talent',
    organizationUnitName: isIt ? 'Information Technology' : peopleOperations ? 'People Operations' : 'Talent & Culture',
    organizationUnitType: isIt ? 'DEPARTMENT' : 'TEAM',
    positionCode: position.code, positionName: position.name,
    assignmentResolution: 'RESOLVED', assignmentSource: 'API', externalEntityId: 'entity-tcf',
    externalDepartment: isIt ? 'Information Technology' : 'Human Resource Management', externalTeamId: isIt ? null : (peopleOperations ? 'unit-people-operations' : 'unit-talent'),
    externalPosition: null, managerId: null, managerName: null, isActive: true,
    lastSyncedAt: new Date().toISOString()
  }
})

if (process.env.SMOKE_DIRECTORY_ERROR) {
  DIRECTORY.push({
    ...DIRECTORY[0], id: 'employee-invalid', externalId: 'external-invalid', employeeCode: 'TH1999',
    fullName: 'Missing Email Example', firstName: 'Missing', lastName: 'Email Example', email: null
  })
}

const REQUISITIONS = {
  mine: [{ id: 91, docNo: 'REQ-2026-0091', status: 'SUBMITTED', requester: { id: 1, tcgUserId: 'smoke-user', employeeCode: 'TH1065', displayName: 'Piyatida Kalaboot' }, requesterDepartment: { id: 2, code: 'HR', nameEn: 'Human Resources' }, sourceWarehouse: { id: 2, code: 'WH-HR', name: 'HR Store' }, isCrossDepartment: false, needByDate: null, purpose: 'เอกสารสำหรับพนักงานใหม่', lineCount: 2, createdAt: new Date().toISOString(), rowVersion: 1 }],
  incoming: [{ id: 72, docNo: 'REQ-2026-0072', status: 'APPROVED', requester: { id: 7, tcgUserId: 'it-user', employeeCode: 'TH5002', displayName: 'Surasak Nakngam' }, requesterDepartment: { id: 3, code: 'IT', nameEn: 'Information Technology' }, sourceWarehouse: { id: 2, code: 'WH-HR', name: 'HR Store' }, isCrossDepartment: true, needByDate: null, purpose: 'เบิกอุปกรณ์สำนักงาน', lineCount: 3, createdAt: new Date().toISOString(), rowVersion: 1 }]
}

/** Two HR mailbox batches: one ready to create, one part done. */
const PROVISIONING_REQUESTS = [
  {
    id: 41,
    serviceId: '1015571',
    status: 'SUBMITTED',
    note: 'September intake',
    requestedBy: { id: 1, displayName: 'Piyatida Kalaboot', employeeCode: 'TH1065' },
    requesterDepartment: { id: 2, code: 'HR', nameEn: 'Human Resources' },
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    createdAt: new Date(Date.now() - 7200000).toISOString(),
    updatedAt: new Date(Date.now() - 7200000).toISOString(),
    mine: true,
    counts: { total: 2, created: 0, failed: 0, skipped: 0, pending: 2 },
    items: [
      { id: 101, lineNo: 1, employeeRef: 'TH2088', address: 'S.Marisa@tokyoconsultingfirmthailand.com', displayName: 'Marisa Samakkasettakorn', jobTitle: null, department: 'Accounting', startDate: '2026-10-01', note: null, status: 'PENDING', error: null, provisionedAt: null },
      { id: 102, lineNo: 2, employeeRef: null, address: 'N.Surasak@tokyoconsultingfirmthailand.com', displayName: 'Surasak Nakngam', jobTitle: null, department: 'IT', startDate: '2026-10-01', note: null, status: 'PENDING', error: null, provisionedAt: null }
    ]
  },
  {
    id: 40,
    serviceId: '1015571',
    status: 'PARTIAL',
    note: 'August intake',
    requestedBy: { id: 1, displayName: 'Piyatida Kalaboot', employeeCode: 'TH1065' },
    requesterDepartment: { id: 2, code: 'HR', nameEn: 'Human Resources' },
    reviewedBy: { id: 1, displayName: 'Piyatida Kalaboot', employeeCode: 'TH1065' },
    reviewedAt: new Date(Date.now() - 86400000).toISOString(),
    reviewNote: null,
    createdAt: new Date(Date.now() - 172800000).toISOString(),
    updatedAt: new Date(Date.now() - 86400000).toISOString(),
    mine: true,
    counts: { total: 2, created: 1, failed: 1, skipped: 0, pending: 0 },
    items: [
      { id: 98, lineNo: 1, employeeRef: null, address: 'K.Pimploy@tokyoconsultingfirmthailand.com', displayName: 'Pimploy Kanchana', jobTitle: null, department: 'Legal', startDate: '2026-09-01', note: null, status: 'CREATED', error: null, provisionedAt: new Date(Date.now() - 86400000).toISOString() },
      { id: 99, lineNo: 2, employeeRef: null, address: 'C.Anan@tokyoconsultingfirmthailand.com', displayName: 'Anan Chaiyasit', jobTitle: null, department: 'Legal', startDate: '2026-09-01', note: null, status: 'FAILED', error: 'The mail provider refused it: the name is already in use by a group address.', provisionedAt: null }
    ]
  }
]

let workforceReads = 0

let pcFixture = {machine:'TEST-PC',user:'employee-fixture',running:false,message:'',success:false,canRestart:false}
const pcAssetFixture=JSON.parse(JSON.stringify(IT_ASSETS[0]))
pcAssetFixture.attributes.condition='FAIR'
const pcInventoryFixture={machine:'TEST-PC',scannedAt:new Date().toISOString(),serialNo:process.env.SMOKE_PC_NEW==='1'?'NEW-SERIAL':pcAssetFixture.serialNo,attributes:{brand:'Lenovo',model:'T14 Gen 5',cpu:'Intel Core Ultra 5',ram:'32 GB',storage:'1 TB SSD',os:'Windows 11 Pro',hostname:'TEST-PC',ipAddress:'192.168.1.44',macAddress:'00:11:22:33:44:55',hardwareUuid:'00112233-4455-6677-8899-AABBCCDDEEFF'},warnings:[]}
contextBridge.exposeInMainWorld('api', {
  timeAttendance: {
    settings: async()=>({ok:false,error:{message:'Attendance reader is unavailable in this isolated layout fixture.'}}),
    records: async()=>({ok:true,value:{records:[],total:0,summary:{total:0,today:0,peopleToday:0,hourly:Array(24).fill(0)}}})
  },
  profileVpn: { onUsernameRequest:()=>()=>{}, onProgress:()=>()=>{} },
  remoteSupport: { installed:async()=>false,setupUrl:async()=>null },
  pcSetup: {
    inspectComputer:async()=>({inventory:pcInventoryFixture,computers:[pcAssetFixture],options:{categories:IT_ASSET_CATEGORIES.filter(c=>c.kind==='COMPUTER'),employees:IT_ASSET_EMPLOYEES,warehouses:[{id:3,name:'IT Store'}],canManage:true},candidates:process.env.SMOKE_PC_NEW==='1'?[]:[{asset:pcAssetFixture,matchedBy:['serial number'],strong:true}]}),
    saveComputer:async input=>{if(!input.reason)throw Error('Choose a reason');Object.assign(pcAssetFixture,input.asset,{id:input.assetId||99,rowVersion:pcAssetFixture.rowVersion+1});return {asset:pcAssetFixture,recordId:123}},
    status: async()=>({...pcFixture}),
    start: async job=>{ if(job.target!=='TEST-PC')throw Error('Wrong computer'); pcFixture={...pcFixture,success:true,canRestart:job.action==='setup',message:'INSTALLATION SUCCESSFUL'} },
    restart: async()=>{ pcFixture.canRestart=false }
  },
  auth: {
    session: async () => ({ ok: true, value: { user: VIEWER_IT
      ? { id: 'smoke-user', employeeId: 'TH2065', name: 'Nutnicha Apayang', username: 'TH2065', role: 'IT', designation: 'IT Officer', email: 'nnutnicah@example-tcf.com', status: 'Active', entityId: 'entity-tcf' }
      : { id: 'smoke-user', employeeId: 'TH1065', name: 'Piyatida Kalaboot', username: 'TH1065', role: 'HR', designation: 'HR Manager', email: 'or_piyatida@example-tcf.com', status: 'Active', entityId: 'entity-tcf' }, signedInAt: new Date().toISOString(), expiresAt: null } }),
    login: async () => ({ ok: false, error: { message: 'Not used by this smoke test.' } }),
    logout: async () => ({ ok: true, value: null })
  },
  profile: {
      photo: async () => ({ ok: true, value: null }),
      leaveRecords: async () => ({ ok: true, value: [
        { id: 'leave-1', type: 'AL', startDate: '2026-10-01', endDate: '2026-10-02', days: 2, reason: 'Family trip', status: 'approved' },
        { id: 'leave-2', type: 'SL', startDate: '2026-09-10', endDate: '2026-09-10', days: 0.5, reason: 'Medical appointment', status: 'approved' }
      ] }),
    leaveBalance: async () => ({ ok: true, value: [
      { code: 'AL', name: 'Annual leave', quota: 10, used: 3, remaining: 7 },
      { code: 'SL', name: 'Sick leave', quota: 30, used: 1.5, remaining: 28.5 },
      { code: 'PL', name: 'Personal leave', quota: 6, used: 2, remaining: 4 }
    ] }),
    attendanceMonth: async (id, month) => {
      const person = DIRECTORY.find((entry) => entry.externalId === id)
      if (!person) return { ok: true, value: null }
      const makeDay = (number, clockIn, clockOut, hours, status, leaveType = null, isLate = false) => {
        const date = `${month}-${String(number).padStart(2, '0')}`
        return [date, { date, clockIn, clockOut, totalHours: hours, status, leaveType,
          flags: { isLate, isEarlyOut: false, missingClockOut: false } }]
      }
      return { ok: true, value: {
        id, employeeCode: person.employeeCode, name: person.fullName,
        department: person.externalDepartment, team: person.organizationUnitName,
        summary: { daysWorked: 18, daysLate: 2, daysAbsent: 1, totalHours: 143.5 },
        daily: Object.fromEntries([
          makeDay(1, '08:42:00', '17:38:00', 8.1, 'present'),
          makeDay(2, '09:14:00', '18:02:00', 7.8, 'present', null, true),
          makeDay(3, null, null, 0, 'leave', 'Annual leave')
        ])
      } }
    }
  },
  organization: {
    summary: async () => ({ ok: true, value: {
      databasePath: 'smoke', schemaVersion: 1,
      employees: { total: DIRECTORY.length, active: DIRECTORY.length, inactive: 0, withEmail: DIRECTORY.length },
      assignments: { RESOLVED: DIRECTORY.length, PARTIAL: 0, UNRESOLVED: 0 }, lastSync: null
    } }),
    workforcePresence: async () => {
      workforceReads += 1
      const arrivals = [
        { employeeId: 'employee-1', employeeCode: 'TH1065', fullName: 'Piyatida Kalaboot', firstScanAt: new Date(new Date().setHours(7, 42, 0, 0)).toISOString(), rank: 1, points: 5, sourceId: 'tcf', sourceName: 'HQ Thai CC Building' },
        { employeeId: 'employee-2', employeeCode: 'TH1068', fullName: 'Preamrutai Jeensorn', firstScanAt: new Date(new Date().setHours(7, 48, 0, 0)).toISOString(), rank: 2, points: 3, sourceId: 'iapf', sourceName: 'IAPF office' },
        ...(workforceReads > 1
          ? [{ employeeId: 'employee-3', employeeCode: 'TH5002', fullName: 'Surasak Nakngam', firstScanAt: new Date().toISOString(), rank: 3, points: 1 }]
          : [])
      ]
      return { ok: true, value: {
        present: workforceReads > 1 ? 35 : 34,
        total: 70,
        unmatchedScans: 6,
        arrivals,
        recognition: {
          periodStart: '2026-08-21', periodEnd: '2026-09-20', announcedOn: '2026-09-21', createdAt: new Date().toISOString(),
          leaders: [{ employeeId: 'employee-1', employeeCode: 'TH1065', fullName: 'Piyatida Kalaboot', points: 55, firstPlaceDays: 8, secondPlaceDays: 4, thirdPlaceDays: 3 }]
        },
        status: 'live',
        updatedAt: new Date().toISOString(),
        message: '6 scanner users were not found in the active employee directory.',
        sources: [
          { id: 'tcf', name: 'HQ Thai CC Building', status: 'live', message: null },
          { id: 'iapf', name: 'IAPF office', status: 'live', message: null }
        ]
      } }
    },
    employees: async () => ({ ok: true, value: DIRECTORY }),
    catalog: async () => ({ ok: true, value: {
      units: [
        { id: 'unit-hr', code: 'HR', name: 'Human Resource Management', type: 'DEPARTMENT', parentId: null, legalEntityId: 'entity-tcf', depth: 0, employeeCount: 6 },
        { id: 'unit-people-operations', code: 'HR-OPS', name: 'People Operations', type: 'TEAM', parentId: 'unit-hr', legalEntityId: 'entity-tcf', depth: 1, employeeCount: 3 },
        { id: 'unit-talent', code: 'HR-TAL', name: 'Talent & Culture', type: 'TEAM', parentId: 'unit-hr', legalEntityId: 'entity-tcf', depth: 1, employeeCount: 3 },
        { id: 'unit-it', code: 'IT', name: 'Information Technology', type: 'DEPARTMENT', parentId: null, legalEntityId: 'entity-tcf', depth: 0, employeeCount: 1 }
      ],
      positions: [
        { id: 'position-hr-manager', code: 'HR-MGR', name: 'HR Manager', rankOrder: 90, isManagement: true },
        { id: 'position-hr-senior', code: 'HR-SR', name: 'Senior HR Officer', rankOrder: 60, isManagement: false },
        { id: 'position-hr-officer', code: 'HR-OFF', name: 'HR Officer', rankOrder: 40, isManagement: false },
        { id: 'position-it-officer', code: 'IT-OFF', name: 'IT Officer', rankOrder: 40, isManagement: false }
      ]
    } })
  },
  asset: {
    address: async () => ({ ok: true, value: 'smoke://asset' }),
    connect: async () => ({ ok: true, value: { health: { status: 'ok', database: 'up', time: new Date().toISOString() }, version: { name: 'TCF ASSET API', version: 'smoke', apiVersion: 'v1' }, me: VIEWER_IT
      ? { user: { id: 7, tcgUserId: 'smoke-user', employeeCode: 'TH2065', displayName: 'Nutnicha Apayang' }, department: { id: 3, code: 'IT', nameEn: 'Information Technology', nameTh: null, ownsStock: true, portalDepartment: 'it', isActive: true }, roles: process.env.SMOKE_ASSET_REPORTS === '1' ? [{role:'DEPT_HEAD',departmentId:3,warehouseId:null}] : [], can: { request: true, administer: false, audit: false, headOfDepartmentIds: [3], keeperOfWarehouseIds: [3] } }
      : { user: { id: 1, tcgUserId: 'smoke-user', employeeCode: 'TH1065', displayName: 'Piyatida Kalaboot' }, department: { id: 2, code: 'HR', nameEn: 'Human Resources', nameTh: null, ownsStock: true, portalDepartment: 'hr', isActive: true }, roles: [], can: { request: true, administer: false, audit: false, headOfDepartmentIds: [2], keeperOfWarehouseIds: [2] } } } }),
    request: async ({ path, query = {}, method = 'GET', body = {} }) => {
      if (path === '/email-provisioning/new-starters/today') return { ok: true, value: process.env.SMOKE_NEW_STARTER === '1'
        ? [{ id: 901, displayName: 'Emily Chen', jobTitle: 'Marketing Specialist', department: 'Marketing Department',
          startDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date()),
          tcgUserId: 'u-emily', photoId: null }] : [] }
      if(path.startsWith('/it-assets')&&process.env.SMOKE_IT_ASSETS==='1')return itAssetFixture(path,method,body)
      if (path === '/email-password-reset/check') return { ok: true, value: {
        address: body.address, providerName: 'THAI DATA', domain: 'tokyoconsultingfirmthailand.com', simulated: true
      } }
      if (path === '/email-password-reset/reset') return { ok: true, value: {
        address: body.address, providerName: 'THAI DATA', simulated: true, kind: 'changed',
        password: body.mode === 'manual' ? body.password : 'Demo-Only42!AbcdE', passwordChangeRequired: false
      } }
      if (path === '/it-issues') return { ok: true, value: {issues:[],total:0,page:1,pageSize:25,canManage:VIEWER_IT} }
      if (path === '/app-control') return { ok: true, value: {
        ...(GROUPS_FIXTURE?{catalog:PROGRAM_CATALOG.map(row=>({...row})),department:VIEWER_IT?'it':'hr'}:{}),
        disabled: [...SMOKE_DISABLED_PROGRAMS], enabled: [...SMOKE_ENABLED_PROGRAMS], canManage: VIEWER_IT, matrix: VIEWER_IT?ACCESS_MATRIX:[], access:Object.fromEntries(ACCESS_MATRIX.filter(r=>r.department===(VIEWER_IT?'it':'hr')).map(r=>[r.moduleId,r.level]))
      } }
      if(path.startsWith('/app-control/catalog/')&&method==='PUT') {
        const group=PROGRAM_CATALOG.find(g=>g.moduleId===path.split('/').at(-1))
        if(!VIEWER_IT||!group||group.moduleId==='app-control'||group.revision!==body.revision)return {ok:false,error:{message:'Program group conflict'}}
        Object.assign(group,{scope:body.scope,ownerDepartment:body.ownerDepartment,revision:group.revision+1})
        if(group.scope==='department')for(const row of ACCESS_MATRIX.filter(r=>r.moduleId===group.moduleId)){row.level=row.department===group.ownerDepartment?(body.ownerAccess||'manage'):'none';row.revision++}
        return {ok:true,value:{...group}}
      }
      if (path.startsWith('/app-control/departments/') && method === 'PUT') {
        const [, , , department, moduleId] = path.split('/')
        const row=ACCESS_MATRIX.find(r=>r.department===department&&r.moduleId===moduleId)
        if(!VIEWER_IT||!row||row.revision!==body.revision)return {ok:false,error:{message:'Permission conflict'}}
        row.level=body.level;row.revision++;return {ok:true,value:{...row}}
      }
      if (path.startsWith('/app-control/') && method === 'PUT') {
        const moduleId = path.slice('/app-control/'.length)
        if (body.enabled) { SMOKE_DISABLED_PROGRAMS.delete(moduleId); SMOKE_ENABLED_PROGRAMS.add(moduleId) }
        else { SMOKE_DISABLED_PROGRAMS.add(moduleId); SMOKE_ENABLED_PROGRAMS.delete(moduleId) }
        return { ok: true, value: { moduleId, enabled: body.enabled } }
      }
      if (path === '/workforce/leaves') return { ok: true, value: {
        date: '2026-10-09', updatedAt: new Date().toISOString(),
        approved: [{ id: 'approved-1', employeeId: 'smoke-user', name: 'Alice Example', nickname: null,
          leaveType: 'Annual leave', startDate: '2026-10-08', endDate: '2026-10-09', days: 2,
          waitingOn: null, approvedSteps: 2, totalSteps: 2 }],
        pending: [{ id: 'pending-1', employeeId: 'u-preamrutai', name: 'Bob Example', nickname: 'Bob',
          leaveType: 'Personal leave', startDate: '2026-10-09', endDate: '2026-10-09', days: 0.5,
          waitingOn: 'Department manager', approvedSteps: 1, totalSteps: 2 }]
      } }
      if (path === '/workforce/member-status') return { ok: true, value: {
        date: new Date().toISOString().slice(0, 10), updatedAt: new Date().toISOString(), attendanceAvailable: true,
        members: DIRECTORY.map((person, index) => ({
          employeeId: person.externalId,
          presenceStatus: person.externalId === 'smoke-user' ? SMOKE_PRESENCE : ['offline', 'busy', 'online'][index % 3],
          attendanceStatus: ['at-office', 'leave', 'no-record'][index % 3]
        }))
      } }
      if (path === '/chat/presence') {
        if (method === 'PUT') SMOKE_PRESENCE = body.status
        return { ok: true, value: { status: SMOKE_PRESENCE } }
      }
      if (path === '/chat/updates') {
        const live = process.env.SMOKE_CHAT_LIVE === '1'
        if (query.revision) await new Promise((resolve) => setTimeout(resolve, live && SMOKE_CHAT_STEP === 0 ? 1800 : 4000))
        if (live && query.revision) SMOKE_CHAT_STEP = 1
        const rows = live && SMOKE_CHAT_STEP === 0 ? [] : SMOKE_CHAT_ROWS.map((row, index) => ({ ...row, lastIncomingId: index + 10, lastIncomingMessage: row.lastMessage }))
        return { ok: true, value: { revision: `${SMOKE_CHAT_STEP}:${SMOKE_CHAT_READ_REVISION}`, conversations: rows, unread: { people: rows.filter(row => row.unread > 0).length, messages: rows.reduce((sum, row) => sum + row.unread, 0) } } }
      }
      if (path === '/chat/unread') return { ok: true, value: { people: 1, messages: 2 } }
      if (path === '/chat/conversations') return { ok: true, value: SMOKE_CHAT_ROWS }
      if (path.startsWith('/chat/with/')) {
        if (path.endsWith('/read') && process.env.SMOKE_NOTIFICATION_BADGES === '1') {
          const row = SMOKE_CHAT_ROWS.find(row => row.tcgUserId === path.split('/')[3])
          if (row) row.unread = 0
          SMOKE_CHAT_READ_REVISION++
          return { ok: true, value: { lastReadMessageId: body.throughId } }
        }
        if (method === 'POST') {
          return { ok: true, value: { id: Date.now(), body: body.body ?? '', sentAt: new Date().toISOString(), mine: true } }
        }
        return { ok: true, value: {
          person: { tcgUserId: path.split('/').pop(), employeeCode: 'TH1068', displayName: 'Preamrutai Jeensorn', departmentCode: 'HR', departmentName: 'Human Resources', presenceStatus: 'online' },
          messages: [
            { id: 1, body: 'Hi, can I help with anything?', sentAt: new Date(Date.now() - 180000).toISOString(), mine: false },
            { id: 2, body: 'Could you please check the attendance report?', sentAt: new Date(Date.now() - 120000).toISOString(), mine: true }
          ]
        } }
      }
      if (path === '/announcements/for-me') return { ok: true, value: process.env.SMOKE_NEW_STARTER === '1' || rankedHome
        ? [{ id: 41, title: 'Department team update', body: 'Please review the updated team schedule.',
          postedAt: new Date().toISOString(), startsAt: new Date(Date.now() - 60_000).toISOString(),
          endsAt: new Date(Date.now() + 86_400_000).toISOString(), allDepartments: true,
          fromDepartment: 'hr', fromDepartmentName: 'Human Resources', postedByName: 'Piyatida Kalaboot',
          postedByEmployeeCode: 'TH1065', audience: [], mine: false }] : [] }
      if (path.startsWith('/announcements/posted-by/')) {
        return { ok: true, value: { mayPost: true, yourLevel: 'Manager', announcements: [] } }
      }
      if (path === '/announcements' && method === 'POST') {
        return { ok: true, value: {
          id: Date.now(), title: body.title ?? '', body: body.body ?? '', postedAt: new Date().toISOString(),
          fromDepartment: 'hr', fromDepartmentName: 'Human Resources', postedByName: 'Piyatida Kalaboot',
          postedByEmployeeCode: 'TH1065', audience: body.audience ?? [], mine: true
        } }
      }
      if (path === '/workspace/home') {
        if (method === 'PUT') workspaceHome = { data: body, rowVersion: workspaceHome.rowVersion + 1, updatedAt: new Date().toISOString() }
        return { ok: true, value: workspaceHome }
      }
      if (path === '/configuration-reminders' || path === '/configuration-reminders/for-me') {
        return { ok: true, value: [] }
      }
      if (path === '/configuration-reminders/directadmin-credential') {
        return { ok: true, value: {
          configured: true, login: 'mailadmin', loginKeyHint: '••••••••fixture',
          updatedAt: new Date().toISOString(),
          updatedBy: { id: 3, displayName: 'Ittipat IT', employeeCode: 'EP-3' }
        } }
      }
      if (path === '/configuration-reminders/directadmin-credential/test') {
        return { ok: true, value: {
          connected: true,
          mailboxCount: 14,
          checkedAt: new Date().toISOString(),
          message: 'Connected to DirectAdmin. 14 mailboxes are visible.'
        } }
      }
      if (path === '/configuration-reminders/thaidata-credential') {
        return { ok: true, value: {
          configured: true, tokenHint: '••••••••fixture',
          expiresAt: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(),
          expiresOn: '2026-10-02', remindOn: '2026-10-01', minutesLeft: 240, expired: false,
          updatedAt: new Date().toISOString(),
          updatedBy: { id: 3, displayName: 'Ittipat IT', employeeCode: 'EP-3' }
        } }
      }
      if (path === '/configuration-reminders/thaidata-credential/test') {
        return { ok: true, value: {
          connected: true,
          mailboxCount: 72,
          checkedAt: new Date().toISOString(),
          message: 'Connected to THAI DATA. 72 mailboxes are visible.'
        } }
      }
      // Email for New Employee. The stand-in answers as the server would for
      // somebody in HR: they may enter, check and create a mailbox batch.
      if (path.startsWith('/email-provisioning')) {
        if (COMPUTER_DEMO && path.startsWith('/email-provisioning/computers/')) {
          if (path.endsWith('/completed-handovers')) return { ok: true, value: COMPUTER_DEMO
            .filter(row => row.status === 'FULFILLED')
            .map(row => ({ id: row.id, employeeName: row.employeeName, emailAddress: row.emailAddress,
              mobile: row.phone, department: row.department, handledAt: row.handledAt || new Date().toISOString() })) }
          if (path.endsWith('/updates')) {
            await new Promise(resolve => setTimeout(resolve, 300))
            if (COMPUTER_DEMO_OFFLINE) return { ok: false, error: { message: 'Offline smoke fixture' } }
            return { ok: true, value: { revision: JSON.stringify([COMPUTER_DEMO_STOCK, COMPUTER_DEMO]), notify: !COMPUTER_DEMO_HR, notifyPickup: COMPUTER_DEMO_HR,
              requests: COMPUTER_DEMO.filter(row => !COMPUTER_DEMO_HR || row.status === 'READY').map(({ id, employeeName, emailAddress, department, status, pickedBy, readyAt }) => ({ id, employeeName, department, status, pickedBy, ...(COMPUTER_DEMO_HR ? { emailAddress, readyAt } : {}) })) } }
          }
          if (path.endsWith('/availability') || path.endsWith('/stock')) {
            if (method === 'PUT') COMPUTER_DEMO_STOCK = body.onHand
            const reserved = COMPUTER_DEMO.filter(row => ['REQUESTED', 'READY'].includes(row.status)).length
            return { ok: true, value: { onHand: COMPUTER_DEMO_STOCK, reserved, available: COMPUTER_DEMO_STOCK - reserved } }
          }
          if (path.endsWith('/requests')) return { ok: true, value: COMPUTER_DEMO }
          const action = path.match(/\/requests\/(\d+)\/(pick|ready|fulfill|unable)$/)
          if (action) {
            const row = COMPUTER_DEMO.find(row => row.id === Number(action[1]))
            if (action[2] === 'pick') { row.pickedBy = { id: 1, displayName: 'IT Employee' }; row.canPick = false; row.canResolve = true }
            else if (action[2] === 'ready') { row.status = 'READY'; row.readyAt = new Date().toISOString() }
            else { row.status = action[2] === 'fulfill' ? 'FULFILLED' : 'UNABLE'; row.canResolve = false; row.failureReason = action[2] === 'unable' ? body.reason : null; if (action[2] === 'fulfill') COMPUTER_DEMO_STOCK-- }
            return { ok: true, value: row }
          }
        }
        if (path === '/email-provisioning/computers/availability') {
          return { ok: true, value: { onHand: 3, reserved: 1, available: 2 } }
        }
        if (path === '/email-provisioning/computers/requests') {
          return { ok: true, value: [{
            id: 17, emailAddress: 'new.employee@example.com', employeeName: 'New Employee',
            initialPassword: 'Demo-only-Pass42!',
            phone: '0812345678', department: 'Accounting', birthDate: '2000-02-29',
            status: SMOKE_COMPUTER_UNABLE ? 'UNABLE' : 'REQUESTED', requestedAt: '2026-10-07T04:00:00Z',
            pickedBy: SMOKE_COMPUTER_PICKED ? { id: 1, displayName: 'IT Employee' } : null,
            pickedAt: SMOKE_COMPUTER_PICKED ? '2026-10-07T04:01:00Z' : null,
            handledAt: SMOKE_COMPUTER_UNABLE ? '2026-10-07T04:02:00Z' : null,
            failureReason: SMOKE_COMPUTER_UNABLE ? 'Computer failed inspection' : null,
            canPick: !SMOKE_COMPUTER_PICKED, canResolve: SMOKE_COMPUTER_PICKED && !SMOKE_COMPUTER_UNABLE
          }] }
        }
        if (path === '/email-provisioning/computers/requests/17/pick') {
          SMOKE_COMPUTER_PICKED = true
          return { ok: true, value: {} }
        }
        if (path === '/email-provisioning/computers/requests/17/unable') {
          SMOKE_COMPUTER_UNABLE = true
          return { ok: true, value: {} }
        }
        if (path.endsWith('/settings')) {
          return { ok: true, value: {
            serviceId: '1015571',
            domain: 'tokyoconsultingfirmthailand.com',
            webmailUrl: 'https://mail-359.thaidata.cloud/',
            simulated: false,
            mayRequest: !VIEWER_IT,
            mayProvision: !VIEWER_IT,
            requiresOperatorToken: false,
            tokenStrategy: 'STORED_CONFIGURATION',
            defaultServiceId: '1015571',
            services: [
              {
                serviceId: '1015571', domain: 'tokyoconsultingfirmthailand.com',
                webmailUrl: 'https://mail-359.thaidata.cloud/', providerName: 'THAI DATA', simulated: false,
                requiresOperatorCredential: false, credentialConfigured: true, credentialStrategy: 'STORED_CONFIGURATION',
                credentialLabel: 'Mail provider token',
                credentialPlaceholder: 'Paste the token from your signed-in session on the mail portal',
                credentialHint: 'Used for this run only. It is not saved or logged.',
                passwordChangeRequired: true
              },
              {
                serviceId: 'directadmin:iapf-auditfirm.com', domain: 'iapf-auditfirm.com',
                webmailUrl: 'https://sv-mail4.hostsevenplus.com/roundcube/', providerName: 'DirectAdmin', simulated: false,
                requiresOperatorCredential: false, credentialConfigured: true, credentialStrategy: 'STORED_CONFIGURATION',
                credentialLabel: 'DirectAdmin login and Login Key', credentialPlaceholder: '',
                credentialHint: 'Managed by IT in Configuration Reminders.',
                passwordChangeRequired: false
              }
            ]
          } }
        }
        if (path.endsWith('/connection')) {
          const serviceId = decodeURIComponent(path.split('/').at(-2))
          const operatorRequired = serviceId === '1015571'
          if (process.env.PROVISIONING_QA_PREPARATION) await ipcRenderer.invoke('smoke:provider-check', serviceId)
          if (process.env.PROVISIONING_QA_PREPARATION === 'failure' && !operatorRequired) return { ok: true, value: {
            serviceId, domain: 'iapf-auditfirm.com', state: 'FAILED', ready: false,
            requiresOperatorCredential: false, mailboxCount: null, checkedAt: new Date().toISOString(),
            message: 'The provider connection could not be verified.'
          } }
          return { ok: true, value: {
            serviceId,
            domain: operatorRequired ? 'tokyoconsultingfirmthailand.com' : 'iapf-auditfirm.com',
            state: 'READY', ready: true, requiresOperatorCredential: false,
            mailboxCount: operatorRequired ? 82 : 14, checkedAt: new Date().toISOString(),
            message: 'The provider connection is ready.'
          } }
        }
        if (path.endsWith('/mailboxes')) {
          const serviceId = decodeURIComponent(path.split('/').at(-2))
          const domain = serviceId === '1015571' ? 'tokyoconsultingfirmthailand.com' : 'iapf-auditfirm.com'
          return { ok: true, value: {
            serviceId, domain, checkedAt: new Date().toISOString(),
            addresses: [`admin@${domain}`, `hr@${domain}`, `S.Marisa@${domain}`]
          } }
        }
        if (path.endsWith('/preview')) {
          const requestId = Number(path.split('/').at(-2))
          const draft = PROVISIONING_REQUESTS.find((request) => request.id === requestId)
          return { ok: true, value: {
            ready: true,
            checkedAgainstProvider: true,
            tokenMinutesLeft: 8,
            lines: (draft?.items ?? PROVISIONING_REQUESTS[0].items).map((item) => ({
              lineNo: item.lineNo, address: item.address, displayName: item.displayName,
              problems: [], warnings: [], willCreate: true
            }))
          } }
        }
        if (path.endsWith('/employees/search')) {
          return { ok: true, value: [
            { userId: 11, tcgUserId: 'u-11', employeeCode: 'TH2088', displayName: 'Marisa Samakkasettakorn', department: 'Accounting', tcgRole: 'Junior' }
          ] }
        }
        if (path === '/email-provisioning/requests' && method === 'GET') {
          return { ok: true, value: PROVISIONING_REQUESTS }
        }
        if (path === '/email-provisioning/requests/41' && method === 'GET') {
          return { ok: true, value: PROVISIONING_REQUESTS[0] }
        }
        const details = path.match(/^\/email-provisioning\/requests\/(\d+)\/items\/(\d+)\/details$/)
        if (details && method === 'PATCH') {
          const request = PROVISIONING_REQUESTS.find((row) => row.id === Number(details[1]))
          const item = request?.items.find((row) => row.id === Number(details[2]))
          if (!item) return { ok: false, error: { message: 'Mailbox not found' } }
          Object.assign(item, body, { computerRequestStatus: body.computerChoice === 'REQUEST_IT' ? 'REQUESTED' : null,
            computerRequestPicked: false })
          return { ok: true, value: request }
        }
        if (path === '/email-provisioning/requests' && method === 'POST') {
          const draft = {
            ...PROVISIONING_REQUESTS[0], id: 99, serviceId: body.serviceId, status: 'DRAFT', note: null,
            counts: { total: body.items.length, created: 0, failed: 0, skipped: 0, pending: body.items.length },
            items: body.items.map((item, index) => ({
              ...item, id: 900 + index, lineNo: index + 1, status: 'PENDING', error: null, provisionedAt: null
            }))
          }
          PROVISIONING_REQUESTS.push(draft)
          return { ok: true, value: draft }
        }
        if (path === '/email-provisioning/requests/99' && method === 'PATCH') {
          const draft = PROVISIONING_REQUESTS.find((request) => request.id === 99)
          draft.items = body.items.map((item, index) => ({
            ...item, id: 900 + index, lineNo: index + 1, status: 'PENDING', error: null, provisionedAt: null
          }))
          return { ok: true, value: draft }
        }
        if (path === '/email-provisioning/requests/99/submit') {
          const draft = PROVISIONING_REQUESTS.find((request) => request.id === 99)
          draft.status = 'SUBMITTED'
          return { ok: true, value: draft }
        }
        // The run. Its answer is the one place the one-time passwords exist,
        // so the stand-in has to produce them to show that panel at all.
        if (path.endsWith('/provision')) {
          const created = PROVISIONING_REQUESTS[0].items.map((item, index) => ({
            lineNo: item.lineNo,
            address: item.address,
            displayName: item.displayName,
            status: 'CREATED',
            password: ['Xq7#mHv2Rt8$ePzW', 'Kd4@wTn9Bs6%uYcM'][index]
          }))
          PROVISIONING_REQUESTS[0] = {
            ...PROVISIONING_REQUESTS[0], status: 'COMPLETED',
            counts: { total: 2, created: 2, failed: 0, skipped: 0, pending: 0 },
            items: PROVISIONING_REQUESTS[0].items.map((item) => ({ ...item, status: 'CREATED', provisionedAt: new Date().toISOString() }))
          }
          return { ok: true, value: {
            request: { ...PROVISIONING_REQUESTS[0], status: 'COMPLETED', counts: { total: 2, created: 2, failed: 0, skipped: 0, pending: 0 },
              items: PROVISIONING_REQUESTS[0].items.map((item) => ({ ...item, status: 'CREATED', provisionedAt: new Date().toISOString() })) },
            mailboxes: created,
            halted: null,
            passwordChangeRequired: true,
            notification: {
              subject: 'New employee mailboxes — request #41: 2 mailboxes created',
              body: [
                'Request #41 — September intake',
                'Asked for by Piyatida Kalaboot.',
                'Mailboxes opened by Piyatida Kalaboot.',
                '',
                'Mailboxes created (2):',
                ...created.flatMap((one) => ['', `  ${one.displayName}`, `  Address:   ${one.address}`, `  Password:  ${one.password}`]),
                '',
                'Sign in at https://mail-359.thaidata.cloud/.',
                'Each password is one-time: the mailbox asks for a new one at the first sign-in.'
              ].join('\n'),
              includesPasswords: true
            }
          } }
        }
        return { ok: true, value: PROVISIONING_REQUESTS[0] }
      }
      if (path === '/requisitions') {
        if (COMPUTER_DEMO && query.scope === 'mine') return { ok: true, value: Array.from({ length: 10 }, (_, index) => ({ ...REQUISITIONS.mine[0], id: 100 + index, sourceWarehouse: { id: 3, code: 'WH-IT', name: 'IT Store' } })) }
        if (query.scope === 'mine') return { ok: true, value: REQUISITIONS.mine }
        if (query.scope === 'to-approve') return { ok: true, value: REQUISITIONS.incoming }
        return { ok: true, value: [] }
      }
      return { ok: true, value: [] }
    }
  },
  attendance: {
    records: async ({ startDate, endDate }) => ({ ok: true, value: {
      startDate, endDate,
      employees: DIRECTORY.map((person) => ({
        id: person.externalId, employeeCode: person.employeeCode, name: person.fullName,
        department: person.externalDepartment, team: person.organizationUnitName,
        summary: { daysWorked: 18, daysLate: 2, daysAbsent: 1, totalHours: 143.5 },
        daily: {
          [startDate]: { date: startDate, clockIn: '08:42:00', clockOut: '17:38:00', totalHours: 8.1, status: 'present', leaveType: null, flags: { isLate: false, isEarlyOut: false, missingClockOut: false } },
          [`${startDate.slice(0, 8)}02`]: { date: `${startDate.slice(0, 8)}02`, clockIn: '09:14:00', clockOut: '18:02:00', totalHours: 7.8, status: 'present', leaveType: null, flags: { isLate: true, isEarlyOut: false, missingClockOut: false } },
          [`${startDate.slice(0, 8)}03`]: { date: `${startDate.slice(0, 8)}03`, clockIn: null, clockOut: null, totalHours: 0, status: 'leave', leaveType: 'Annual leave', flags: { isLate: false, isEarlyOut: false, missingClockOut: false } }
        }
      }))
    } }),
    periods: async () => ({
      ok: true,
      value: [
        { key: '2026-10', startDate: '2026-09-21', endDate: '2026-10-20' },
        { key: '2026-09', startDate: '2026-08-21', endDate: '2026-09-20' }
      ]
    })
  },
  // A real file on disk, when one is named. The rows below are the fallback,
  // and they cannot exercise the importer because they skip it entirely.
  selectEmployeeList: async () =>
    process.env.SMOKE_LIST_FILE
      ? {
          ok: true,
          value: {
            canceled: false,
            path: process.env.SMOKE_LIST_FILE,
            // A sandboxed preload has no `require`; the basename is a split.
            fileName: process.env.SMOKE_LIST_FILE.split('\\').pop().split('/').pop(),
            size: 0
          }
        }
      : ({
    ok: true,
    value: { canceled: false, path: 'D:\HR\list.xlsx', fileName: 'TCF Email-name 2026.xlsx', size: 14836 }
  }),
  selectPdfFolder: async () => ({
    ok: true,
    value: { canceled: false, path: FOLDER, pdfCount: 11 }
  }),

  // Forwarded to the real main process so the real engines run.
  runMatch: (folder, employees) => ipcRenderer.invoke('matching:run', folder, employees),

  // The guide's download button. A cancelled save is the honest stand-in:
  // a smoke run must not put a file anywhere.
  saveEmployeeListTemplate: async () => ({ ok: true, value: { canceled: true } }),
  listSenderProfiles: () => COMPUTER_DEMO ? Promise.resolve({ ok: true, value: { profiles: [] } }) : ipcRenderer.invoke('template:profiles'),
  emclient: {
    preview: async () => ({ ok: true, value: '<settings><content/><content/><content/></settings>' }),
    save: async () => ({ ok: true, value: { canceled: true } }),
    share: async () => ({ ok: false, error: { message: 'Sending is disabled in the smoke test.' } })
  },

  // Document Mail Sender. The folder dialog is stood in for; everything that
  // does real work — matching, composing, sending — goes to the real main
  // process, so what these screenshots show is what the tool actually did.
  documents: {
    selectFolder: async () => ({
      ok: true,
      value: { canceled: false, path: DOC_FOLDER, pdfCount: DOC_COUNT }
    }),
    match: (folder, employees) => ipcRenderer.invoke('documents:match', folder, employees),
    preview: (profileId, name, what) =>
      ipcRenderer.invoke('documents:preview', profileId, name, what),
    startRun: (args) => ipcRenderer.invoke('documents:run-start', args),
    sendOneAgain: (args) => ipcRenderer.invoke('documents:send-one', args),
    alreadySent: () => ipcRenderer.invoke('documents:already-sent'),
    // A smoke run must not put a file anywhere.
    saveReport: async () => ({ ok: true, value: { canceled: true } })
  },
  startRun: (args) => ipcRenderer.invoke('run:start', args),
  stopRun: () => ipcRenderer.invoke('run:stop'),
  sendOneAgain: (args) => ipcRenderer.invoke('run:send-one', args),
  alreadySent: () => ipcRenderer.invoke('run:already-sent'),
  reportSaved: () => ipcRenderer.invoke('run:report-saved'),
  onRunProgress: (listener) => {
    const handler = (_e, progress) => listener(progress)
    ipcRenderer.on('run:progress', handler)
    return () => ipcRenderer.off('run:progress', handler)
  },
  previewMessage: (profileId, period, recipientName) =>
    ipcRenderer.invoke('template:preview', profileId, period, recipientName),
  importEmployees: async (path, options) =>
    process.env.SMOKE_LIST_FILE
      ? ipcRenderer.invoke('employees:import', path, options ?? {})
      : ({
    ok: true,
    value: {
      employees: ROWS.map(([employeeId, fullName, email], i) => {
        const [firstName, ...rest] = fullName.split(' ')
        return { sourceRow: i + 2, employeeId, email, fullName, firstName, lastName: rest.join(' ') }
      }),
      issues: [
        { sourceRow: 6, severity: 'error', field: 'email',
          message: 'This email address is not valid.', value: 'wsuchada@tokyoconsulting' },
        { sourceRow: 11, severity: 'error', field: 'employeeId',
          message: 'Employee ID TH1203 appears on rows 11 and 14.', value: 'TH1203' },
        { sourceRow: 9, severity: 'warning', field: 'name',
          message: 'This name is a single word, so only the first name can be checked against the PDF.',
          value: 'Somchai' }
      ],
      totalRows: 10,
      columns: { employeeId: 'ID', email: 'e-mail', name: 'Name' },
      sheetName: 'Sheet1',
      fileName: 'TCF Email-name 2026.xlsx'
    }
  }),
  // Settings go to the real main process — reading them touches only this
  // machine's own config file, never the network.
  settingsStatus: () => ipcRenderer.invoke('smtp:status'),
  saveSettings: (patch, password) => ipcRenderer.invoke('smtp:save', patch, password),
  // Never actually dialled from a screenshot run.
  verifyMailServer: async () => ({
    ok: false,
    error: {
      message: 'Could not reach the email server. Check that you are connected to the company network, then try again.',
      detail: 'ECONNREFUSED · connect ECONNREFUSED 203.0.113.24:587'
    }
  })
})
