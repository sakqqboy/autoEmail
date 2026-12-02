// Sample data for the prototype. One story, told the same on every screen:
// the IT store on 30 September 2026, in the middle of its monthly count.
// Names are invented except the signed-in administrator's.

window.DATA = {
  today: '30 Sep 2026',
  me: { name: 'Surasak Nakngam', code: 'TH5002', dept: 'IT' },

  store: {
    code: 'WH-IT', name: 'Information Technology Store', dept: 'Information Technology',
    keepers: 'Somchai Jaidee', locations: 5, items: 14, low: 3, out: 1, inTransit: 1
  },

  stores: [
    { code: 'WH-ACC', name: 'Accounting', badge: 'accounting', shared: 18 },
    { code: 'WH-HR', name: 'HR', badge: 'hr', shared: 6 },
    { code: 'WH-IT', name: 'IT', badge: 'it', shared: 10 },
    { code: 'WH-LEGAL', name: 'Legal', badge: 'legal', shared: 6 },
    { code: 'WH-MA', name: 'M&A', badge: 'ma', shared: 0 }
  ],

  // qty in the base unit; pack = [unit, factor] when it also comes in a bigger one
  items: [
    { code: 'PAPER-A4-80', en: 'A4 paper 80 gsm', th: 'กระดาษ A4 80 แกรม', cat: 'Stationery', type: 'CONSUMABLE', unit: 'sheet', pack: ['ream', 500], qty: 4500, reorder: 1000, loc: 'CAB-A2', share: true },
    { code: 'TONER-HP26A', en: 'HP 26A toner', th: 'ตลับหมึก HP 26A', cat: 'Printing', type: 'CONSUMABLE', unit: 'piece', qty: 2, reorder: 3, loc: 'CAB-B1', share: true },
    { code: 'CBL-USBC-1M', en: 'USB-C cable 1 m', th: 'สาย USB-C 1 เมตร', cat: 'Cables', type: 'CONSUMABLE', unit: 'piece', qty: 34, reorder: 10, loc: 'SHELF-C3', share: true },
    { code: 'CBL-HDMI-2M', en: 'HDMI cable 2 m', th: 'สาย HDMI 2 เมตร', cat: 'Cables', type: 'CONSUMABLE', unit: 'piece', qty: 12, reorder: 5, loc: 'SHELF-C3', share: true },
    { code: 'LAN-CAT6-3M', en: 'LAN cable Cat6 3 m', th: 'สายแลน Cat6 3 เมตร', cat: 'Cables', type: 'CONSUMABLE', unit: 'piece', qty: 3, reorder: 8, loc: 'SHELF-C3', share: true },
    { code: 'BATT-AA', en: 'AA batteries', th: 'ถ่าน AA', cat: 'Consumables', type: 'CONSUMABLE', unit: 'piece', pack: ['pack', 4], qty: 48, reorder: 24, loc: 'SHELF-C3', share: true },
    { code: 'MARKER-WB-BLK', en: 'Whiteboard marker, black', th: 'ปากกาไวท์บอร์ด สีดำ', cat: 'Stationery', type: 'CONSUMABLE', unit: 'piece', pack: ['box', 12], qty: 36, reorder: 12, loc: 'SHELF-C3', share: true },
    { code: 'MOUSE-M190', en: 'Logitech M190 mouse', th: 'เมาส์ไร้สาย Logitech M190', cat: 'Peripherals', type: 'CONSUMABLE', unit: 'piece', qty: 0, reorder: 4, loc: 'SHELF-C4', share: true },
    { code: 'KB-K120', en: 'Logitech K120 keyboard', th: 'คีย์บอร์ด Logitech K120', cat: 'Peripherals', type: 'CONSUMABLE', unit: 'piece', qty: 7, reorder: 4, loc: 'SHELF-C4', share: true },
    { code: 'HEADSET-EV30', en: 'Jabra Evolve2 30 headset', th: 'หูฟัง Jabra Evolve2 30', cat: 'Peripherals', type: 'CONSUMABLE', unit: 'piece', qty: 6, reorder: 2, loc: 'SHELF-C4', share: true },
    { code: 'HUB-USBC-7', en: 'USB-C hub, 7 ports', th: 'ฮับ USB-C 7 พอร์ต', cat: 'Peripherals', type: 'CONSUMABLE', unit: 'piece', qty: 4, reorder: 2, loc: 'SHELF-C4', share: false },
    { code: 'NB-LENOVO-T14', en: 'Lenovo ThinkPad T14', th: 'โน้ตบุ๊ก Lenovo ThinkPad T14', cat: 'Computers', type: 'ASSET', unit: 'piece', qty: 3, reorder: 1, loc: 'CAGE-1', share: false },
    { code: 'MON-P2422H', en: 'Dell P2422H monitor 24"', th: 'จอ Dell P2422H 24 นิ้ว', cat: 'Computers', type: 'ASSET', unit: 'piece', qty: 5, reorder: 2, loc: 'CAGE-1', share: false },
    { code: 'SSD-870-1TB', en: 'Samsung 870 EVO SSD 1 TB', th: 'SSD Samsung 870 EVO 1 TB', cat: 'Computers', type: 'ASSET', unit: 'piece', qty: 1, reorder: 2, loc: 'CAGE-1', share: false }
  ],

  // What the HR store shares with other departments (the catalogue's example).
  hrItems: [
    { code: 'BADGE-VISITOR', en: 'Visitor badge', th: 'บัตรผู้มาติดต่อ', unit: 'piece', qty: 120 },
    { code: 'LANYARD-BLUE', en: 'Lanyard, blue', th: 'สายคล้องบัตร สีน้ำเงิน', unit: 'piece', qty: 64 },
    { code: 'ENV-A4-BRN', en: 'A4 envelope, brown', th: 'ซองน้ำตาล A4', unit: 'piece', pack: ['box', 50], qty: 350 },
    { code: 'FOLDER-CLEAR', en: 'Clear folder A4', th: 'แฟ้มซองพลาสติกใส A4', unit: 'piece', pack: ['pack', 12], qty: 96 },
    { code: 'SANITIZER-500', en: 'Hand sanitizer 500 ml', th: 'เจลล้างมือ 500 มล.', unit: 'bottle', qty: 8 },
    { code: 'FIRSTAID-REFILL', en: 'First-aid kit refill', th: 'ชุดเติมกล่องปฐมพยาบาล', unit: 'set', qty: 0 }
  ],

  locations: [
    ['CAB-A2', 'Cabinet A, shelf 2'], ['CAB-B1', 'Cabinet B, shelf 1'], ['SHELF-C3', 'Shelf C3'],
    ['SHELF-C4', 'Shelf C4'], ['CAGE-1', 'Locked cage']
  ],

  // Waiting for whoever is signed in (as head and keeper of IT).
  waiting: [
    { icon: 'clipboard-check', title: 'REQ-202609-0021 · HR', sub: '2 USB-C cables, 1 HDMI cable', status: ['To approve', 'info', 'hourglass'] },
    { icon: 'clipboard-check', title: 'REQ-202609-0023 · Legal', sub: '2 HP 26A toner', status: ['To approve', 'info', 'hourglass'] },
    { icon: 'package-minus', title: 'REQ-202609-0017 · JP Management', sub: '1 Jabra Evolve2 30 headset', status: ['To issue', 'warn', 'package'] },
    { icon: 'package-minus', title: 'REQ-202609-0019 · Accounting', sub: '2 of 5 reams still to give', status: ['Part issued', 'warn', 'package'] },
    { icon: 'sliders-horizontal', title: 'ADJ-202609-0004 · IT store', sub: '2 reams damaged — needs a head', status: ['To approve', 'info', 'hourglass'] }
  ],

  // Requisitions raised by the signed-in person.
  mine: [
    { no: 'REQ-202609-0024', store: 'Accounting store', purpose: 'Calculator for the budget review', lines: '1 Casio calculator', created: '30 Sep 2026', step: 0, status: ['Draft', 'neutral', 'pencil'], waiting: 'You — send it when ready' },
    { no: 'REQ-202609-0015', store: 'HR store', purpose: 'Visitor badges for the October audit', lines: '20 visitor badges', created: '24 Sep 2026', step: 3, status: ['Approved', 'ok', 'circle-check'], waiting: 'HR stock keeper to hand it over' },
    { no: 'REQ-202609-0012', store: 'Legal store', purpose: 'Contract binders for IT vendor files', lines: '10 binders', created: '19 Sep 2026', step: 2, stopped: true, status: ['Rejected', 'danger', 'circle-x'], waiting: 'Rejected by the Legal head: "Binders are for client files only — order your own."' },
    { no: 'REQ-202609-0009', store: 'Accounting store', purpose: 'Envelopes for payslip re-sends', lines: '1 box of A4 envelopes', created: '12 Sep 2026', step: 5, status: ['Received', 'ok', 'badge-check'], waiting: 'Done — received 15 Sep 2026' }
  ],

  approvals: [
    { no: 'REQ-202609-0021', who: 'Wipawadee Lar-on', dept: 'HR', need: '2 Oct 2026', age: '3 hours ago', purpose: 'New starters on 1 October',
      lines: [['USB-C cable 1 m', 2, 'piece', 34], ['HDMI cable 2 m', 1, 'piece', 12]] },
    { no: 'REQ-202609-0023', who: 'Kanya Srisuk', dept: 'Legal', need: '1 Oct 2026', age: 'Yesterday', purpose: 'The Legal printer is out of toner',
      lines: [['HP 26A toner', 2, 'piece', 2]] }
  ],

  issues: [
    { no: 'REQ-202609-0019', who: 'Somchai Phanit', dept: 'Accounting', approvedBy: 'Anan Wongsa', status: ['Part issued', 'warn', 'package'],
      lines: [{ item: 'A4 paper 80 gsm', unit: 'ream', approved: 5, issued: 3, available: 9, loc: 'CAB-A2' }] },
    { no: 'REQ-202609-0017', who: 'Nutnicha Apayang', dept: 'JP Management', approvedBy: 'Anan Wongsa', status: ['Approved', 'ok', 'circle-check'],
      lines: [{ item: 'Jabra Evolve2 30 headset', unit: 'piece', approved: 1, issued: 0, available: 6, loc: 'SHELF-C4' }] }
  ],

  documents: [
    { no: 'ADJ-202609-0004', type: ['Adjust', 'sliders-horizontal'], status: ['Waiting approval', 'info', 'hourglass'], date: '29 Sep 2026', lines: 1, by: 'Somchai Jaidee', note: 'Damaged — water leak in cabinet A' },
    { no: 'TRF-202609-0003', type: ['Transfer', 'arrow-left-right'], status: ['In transit', 'warn', 'truck'], date: '28 Sep 2026', lines: 1, by: 'Somchai Jaidee', note: 'To HR store — 2 HP 26A toner' },
    { no: 'SCR-202609-0002', type: ['Write-off', 'trash-2'], status: ['Draft', 'neutral', 'pencil'], date: '27 Sep 2026', lines: 2, by: 'Somchai Jaidee', note: 'Expired batteries' },
    { no: 'ISS-202609-0042', type: ['Issue', 'package-minus'], status: ['Posted', 'ok', 'circle-check'], date: '22 Sep 2026', lines: 1, by: 'Somchai Jaidee', note: 'REQ-202609-0019 · Accounting' },
    { no: 'RTN-202609-0001', type: ['Return', 'undo-2'], status: ['Posted', 'ok', 'circle-check'], date: '18 Sep 2026', lines: 1, by: 'Somchai Jaidee', note: 'Unused HDMI cable back from HR' },
    { no: 'RCV-202609-0012', type: ['Receive', 'package-plus'], status: ['Posted', 'ok', 'circle-check'], date: '3 Sep 2026', lines: 3, by: 'Somchai Jaidee', note: 'Delivery note DN-45821' }
  ],

  // The stock card of A4 paper in the IT store.
  ledger: [
    { date: '3 Sep 2026', doc: 'RCV-202609-0012', move: ['Receipt', 'ok', 'package-plus'], qty: 5000, bal: 7000, by: 'Somchai Jaidee', party: 'Supplier · DN-45821' },
    { date: '10 Sep 2026', doc: 'ISS-202609-0011', move: ['Issue', 'info', 'package-minus'], qty: -1000, bal: 6000, by: 'Somchai Jaidee', party: 'HR' },
    { date: '22 Sep 2026', doc: 'ISS-202609-0042', move: ['Issue', 'info', 'package-minus'], qty: -1500, bal: 4500, by: 'Somchai Jaidee', party: 'Accounting' }
  ],

  count: {
    no: 'CNT-202609-0003', period: 'September 2026', mode: 'FREEZE', blind: true, counted: 9, total: 14,
    started: '30 Sep 2026, 09:05', by: 'Somchai Jaidee',
    // [code, counted or null, entries]
    counting: {
      'CAB-A2': [['PAPER-A4-80', 3500, 2]],
      'CAB-B1': [['TONER-HP26A', 2, 1]],
      'SHELF-C3': [['CBL-USBC-1M', 34, 1], ['CBL-HDMI-2M', 12, 1], ['LAN-CAT6-3M', 2, 1], ['BATT-AA', null, 0], ['MARKER-WB-BLK', 38, 1]],
      'SHELF-C4': [['MOUSE-M190', 0, 1], ['KB-K120', 7, 1], ['HEADSET-EV30', null, 0], ['HUB-USBC-7', null, 0]],
      'CAGE-1': [['NB-LENOVO-T14', null, 0], ['MON-P2422H', null, 0], ['SSD-870-1TB', null, 0]]
    },
    // Review: [code, loc, expected, counted, entries text, reason or null, recount?]
    review: [
      ['PAPER-A4-80', 'CAB-A2', 4500, 3500, '3,000 → 3,500', 'LOST', false],
      ['LAN-CAT6-3M', 'SHELF-C3', 3, 2, '2', null, true],
      ['MARKER-WB-BLK', 'SHELF-C3', 36, 38, '38', 'DATA_ERROR', false],
      ['SSD-870-1TB', 'CAGE-1', 1, 0, '0', null, false]
    ],
    history: [
      ['CNT-202608-0002', 'August 2026', 14, 13, 92.86, '4 Sep 2026'],
      ['CNT-202607-0003', 'July 2026', 13, 13, 100, '3 Aug 2026'],
      ['CNT-202606-0001', 'June 2026', 13, 12, 92.31, '2 Jul 2026']
    ]
  },

  reports: [
    ['Stock card', 'Every movement of one item in one store, with the opening balance.', 'scroll-text'],
    ['Movements', 'Everything received, issued, moved and adjusted in a period.', 'arrow-left-right'],
    ['Balance as of a date', 'What each store held at the end of any day — worked out from the ledger.', 'boxes'],
    ['Low stock', 'Items at or below their reorder point, lowest cover first.', 'trending-down'],
    ['Count accuracy', 'Each closed count, how many lines matched, against the 98% target.', 'gauge'],
    ['Cross-department', 'Requests between departments and who approved them.', 'building-2']
  ],

  people: [
    { name: 'Surasak Nakngam', code: 'TH5002', dept: 'IT', source: 'DIRECTORY', roles: [['System administrator', 'gold']], seen: 'Today 08:41' },
    { name: 'Anan Wongsa', code: 'TH6010', dept: 'IT', source: 'DIRECTORY', roles: [['Head · IT', 'info']], seen: 'Today 10:02' },
    { name: 'Somchai Jaidee', code: 'TH1240', dept: 'IT', source: 'DIRECTORY', roles: [['Keeper · IT store', 'info']], seen: 'Today 09:05' },
    { name: 'Wipawadee Lar-on', code: 'TH1203', dept: 'HR', source: 'DIRECTORY', roles: [['Head · HR', 'info']], seen: 'Yesterday' },
    { name: 'Piyatida Kalaboot', code: 'TH1065', dept: 'HR', source: 'DIRECTORY', roles: [['Keeper · HR store', 'info']], seen: '28 Sep 2026' },
    { name: 'Kanya Srisuk', code: 'TH1301', dept: 'Legal', source: 'DIRECTORY', roles: [], seen: 'Yesterday' },
    { name: 'Thandar Aung', code: 'MM144', dept: 'Management', source: 'MANUAL', roles: [['Auditor', 'neutral']], seen: '26 Sep 2026' },
    { name: 'Pimchanok Rattana', code: 'TH2210', dept: null, source: null, roles: [], seen: 'Never' }
  ],

  audit: [
    ['30 Sep 2026 11:32', 'Somchai Jaidee', 'count_line_entries', 'CNT-202609-0003 · A4 paper', 'Counted 3,500 (recount 1)', '10.0.0.21'],
    ['30 Sep 2026 09:00', 'Somchai Jaidee', 'count_sessions', 'CNT-202609-0003', 'Opened · FREEZE', '10.0.0.21'],
    ['29 Sep 2026 16:10', 'Somchai Jaidee', 'stock_documents', 'ADJ-202609-0004', 'Status → WAITING_APPROVAL', '10.0.0.21'],
    ['28 Sep 2026 14:02', 'Surasak Nakngam', 'role_assignments', 'Thandar Aung', 'Added AUDITOR', '10.0.0.5'],
    ['28 Sep 2026 13:55', 'Surasak Nakngam', 'users', 'Thandar Aung', 'Department set by hand → Management', '10.0.0.5'],
    ['22 Sep 2026 14:41', 'Somchai Jaidee', 'stock_documents', 'ISS-202609-0042', 'Status → POSTED', '10.0.0.21']
  ]
}
