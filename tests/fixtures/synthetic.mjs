// Synthetic demo dataset for the Guardium Inventory app. No dependencies; all names/phones are fictional.
export const NOW = '2026-12-01T16:00:00Z'
const NOW_MS = Date.parse(NOW)
const DAY = 86400000

export const draftTerms = 'I acknowledge receiving the uniform and equipment shown in this record for my work with Guardium Security. I will use the items for authorized work, take reasonable care of them, and report loss or damage promptly. Items remain company property unless Guardium Security tells me otherwise. I will return items when requested, replaced, or when my employment ends, except for consumables or items designated as non-returnable. I will raise any difference in quantity or condition with the person recording the issue.'
export const requestSignature = 'By typing my name, I confirm that the information I provided is accurate to the best of my knowledge and that I am submitting this uniform request to Guardium Security for review.'

const uid = (n) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const at = (days, hours = 0) => new Date(NOW_MS - days * DAY - hours * 3600000).toISOString()

const SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL']
const families = [
  { name: 'Black long-sleeve shirt', code: 'LSS', manufacturer: 'Opus', threshold: 3, stock: [6, 12, 16, 18, 14, 10, 8, 5, 3] },
  { name: 'Black sweater', code: 'SWT', manufacturer: 'Opus', threshold: 3, stock: [5, 10, 14, 12, 10, 8, 6, 5, 4] },
  { name: 'Stormtech 3-in-1 jacket', code: 'JKT', manufacturer: 'Stormtech', threshold: 3, stock: [4, 6, 8, 8, 0, 6, 5, 4, 3] },
]
const singles = [
  { name: 'Tie, black', sku: 'UNI-TIE-OS', threshold: 4, available: 0 },
  { name: 'Toque', sku: 'UNI-TQE-OS', threshold: 5, available: 0 },
  { name: 'Cap', sku: 'UNI-CAP-OS', threshold: 5, available: 0 },
]

export const ids = {
  manager: uid(0xa01), issuer: uid(0xa02), approver: uid(0xa03), supervisor: uid(0xa04), buyer: uid(0xa05),
  mainRoom: uid(0x101), shelfB: uid(0x102), shelfC: uid(0x103), bin2: uid(0x104), bin4: uid(0x105),
  northGate: uid(0x201), riverside: uid(0x202),
  terms: uid(0x301), supplier: uid(0x302), order: uid(0x303),
  manufacturerStormtech: uid(0x401), manufacturerOpus: uid(0x402),
  radioHandset: uid(0x501), radio: uid(0x502), dutyBelt: uid(0x503), asset1: uid(0x511), asset2: uid(0x512),
  sku: {},
  emp: {},
  request: {},
  jordanRequest: uid(0x701),
}
const sku = ids.sku
families.forEach((f, fi) => SIZES.forEach((s, si) => { sku[`UNI-${f.code}-${s}`] = uid(0x1000 + fi * 0x20 + si) }))
sku['UNI-TIE-OS'] = uid(0x1100); sku['UNI-TQE-OS'] = uid(0x1101); sku['UNI-CAP-OS'] = uid(0x1102)
const empList = [
  ['jordan', 'Jordan Avery', '1042', '780-555-0142', 'Mobile guards'],
  ['jAvery', 'J. Avery', '0988', '780-555-0177', 'Static guards'],
  ['lee', 'Lee Park', '1051', '780-555-0103', 'Static guards'],
  ['kim', 'Kim Tran', '0931', '780-555-0104', 'Mobile guards', '2026-10-30'],
  ['riley', 'Riley Chen', '1063', '780-555-0105', 'Mobile guards'],
  ['priya', 'Priya Nair', '1070', '780-555-0106', 'Office'],
  ['ana', 'Ana Silva', '1012', '780-555-0107', 'Static guards'],
  ['dev', 'Dev Patel', '1020', '780-555-0108', 'Mobile guards'],
  ['taylor', 'Taylor Brooks', '1077', '780-555-0109', 'Static guards'],
  ['casey', 'Casey Moreno', '1033', '780-555-0110', 'Mobile guards'],
  ['morgan', 'Morgan Ellis', '1005', '780-555-0111', 'Static guards'],
  ['quinn', 'Quinn Dawson', '1016', '780-555-0112', 'Static guards'],
  ['harper', 'Harper Lin', '1024', '780-555-0113', 'Mobile guards'],
  ['noor', 'Noor Rahman', '1038', '780-555-0114', 'Office'],
  ['eli', 'Eli Fraser', '1045', '780-555-0115', 'Static guards'],
  ['mina', 'Mina Cho', '1058', '780-555-0116', 'Mobile guards'],
]
empList.forEach((e, i) => { ids.emp[e[0]] = uid(0x600 + i) })
;['lee', 'taylor', 'riley', 'dev', 'ana', 'casey', 'priya', 'sam', 'marcus', 'kim', 'pat'].forEach((k, i) => { ids.request[k] = uid(0x700 + 2 + i) })
ids.request.jordan = ids.jordanRequest

export const roles = {
  manager: { id: ids.manager, name: 'K. Osei', superadmin: true, permissions: ['inventory', 'people', 'approve', 'issue', 'sites', 'check', 'purchasing', 'import', 'export', 'gps', 'retention', 'admin'], sites: [] },
  issuer: { id: ids.issuer, name: 'P. Shah', superadmin: false, permissions: ['inventory', 'issue'], sites: [] },
  approver: { id: ids.approver, name: 'M. Chen', superadmin: false, permissions: ['approve'], sites: [] },
  buyer: { id: ids.buyer, name: 'R. Singh', superadmin: false, permissions: ['purchasing'], sites: [] },
  supervisor: { id: ids.supervisor, name: 'D. Reyes', superadmin: false, permissions: ['check'], sites: [ids.northGate] },
}
export const staffFor = (role) => {
  const r = roles[role]
  if (!r) throw new Error('Unknown role ' + role)
  return structuredClone(r)
}

export function buildDataset() {
  const records = []
  const stock = []
  const movements = []
  const rec = (id, kind, data, days, closedDays = null, updatedDays = days) =>
    records.push({ id, kind, data, created_at: at(days), updated_at: at(updatedDays), closed_at: closedDays == null ? null : at(closedDays) })
  const st = (item, location, available, inspection = 0) => stock.push({ item, location, available, inspection })

  // Reference data
  rec(ids.mainRoom, 'location', { name: 'Main room', type: 'room', code: 'RM-1' }, 90)
  rec(ids.shelfB, 'location', { name: 'Shelf B', type: 'shelf', code: 'SH-B' }, 90)
  rec(ids.shelfC, 'location', { name: 'Shelf C', type: 'shelf' }, 90)
  rec(ids.bin2, 'location', { name: 'Bin 2', type: 'bin', code: 'B-02' }, 90)
  rec(ids.bin4, 'location', { name: 'Bin 4', type: 'bin', code: 'B-04' }, 90)
  rec(ids.northGate, 'site', { name: 'North Gate', checklist: ['Radio', 'Duty belt', 'First-aid kit', 'Flashlight', 'Visitor log'] }, 80)
  rec(ids.riverside, 'site', { name: 'Riverside Plaza', checklist: ['Radio', 'Key cabinet', 'Fire panel log', 'Flashlight'] }, 80)
  rec(ids.manufacturerStormtech, 'manufacturer', { name: 'Stormtech' }, 90)
  rec(ids.manufacturerOpus, 'manufacturer', { name: 'Opus' }, 90)
  ;['Employment ended', 'Replacement needed', 'Worn'].forEach((name, i) => rec(uid(0x450 + i), 'reason', { name }, 90))
  rec(ids.terms, 'terms', { body: draftTerms }, 60)
  rec(ids.supplier, 'supplier', { name: 'Northline Apparel', email: 'orders@northline.example', phone: '780-555-0190', notes: 'Net 30. Delivers Tuesdays.' }, 90)

  // Items + stock
  const item = (id, data, days = 90) => rec(id, 'item', { manufacturer: '', size: '', requestable: true, serialized: false, ...data }, days)
  const override = {
    'UNI-LSS-M': [[ids.mainRoom, 14]],
    'UNI-LSS-5XL': [[ids.mainRoom, 2]],
    'UNI-SWT-L': [[ids.mainRoom, 0], [ids.shelfB, 0, 3]],
    'UNI-SWT-4XL': [[ids.mainRoom, 1], [ids.bin2, 0, 1]],
    'UNI-JKT-XL': [[ids.mainRoom, 1], [ids.shelfB, 1, 1]],
    'UNI-JKT-5XL': [[ids.mainRoom, 3]],
    'UNI-LSS-L': [[ids.mainRoom, 6], [ids.shelfC, 12]],
  }
  for (const f of families) {
    SIZES.forEach((s, si) => {
      const code = `UNI-${f.code}-${s}`
      item(sku[code], { name: f.name, sku: code, size: s, manufacturer: f.manufacturer, category: 'uniform', threshold: f.threshold, ...(code === 'UNI-LSS-M' && { barcodes: ['4006381333931'] }) })
      for (const [loc, a, i] of override[code] || [[ids.mainRoom, f.stock[si]]]) st(sku[code], loc, a, i || 0)
    })
  }
  for (const s of singles) {
    item(sku[s.sku], { name: s.name, sku: s.sku, size: 'One size', category: 'uniform', threshold: s.threshold })
  }
  st(sku['UNI-TIE-OS'], ids.bin2, 3)
  st(sku['UNI-TQE-OS'], ids.shelfB, 9)
  st(sku['UNI-CAP-OS'], ids.bin4, 0, 2)
  item(ids.radio, { name: 'Radio', sku: 'SITE-RDO', category: 'site', threshold: 2, requestable: false })
  item(ids.dutyBelt, { name: 'Duty belt', sku: 'SITE-DBT', category: 'site', threshold: 3, requestable: false })
  item(ids.radioHandset, { name: 'Radio handset', sku: 'SITE-RHS', category: 'site', threshold: 1, requestable: false, serialized: true })
  st(ids.radio, ids.mainRoom, 6)
  st(ids.dutyBelt, ids.shelfC, 12)
  st(ids.dutyBelt, ids.northGate, 2)
  st(ids.radioHandset, ids.mainRoom, 2)
  rec(ids.asset1, 'asset', { tag: 'RH-001', item: ids.radioHandset, serial: 'SYN-48201', status: 'available', location: ids.mainRoom }, 55)
  rec(ids.asset2, 'asset', { tag: 'RH-002', item: ids.radioHandset, serial: 'SYN-48202', status: 'available', location: ids.mainRoom }, 55)

  // Open order
  rec(ids.order, 'order', {
    supplier: ids.supplier, status: 'open',
    lines: [{ item: sku['UNI-SWT-L'], quantity: 10 }, { item: sku['UNI-CAP-OS'], quantity: 20 }, { item: sku['UNI-TQE-OS'], quantity: 10 }],
  }, 4)

  // Employees
  for (const [k, name, number, phone, group, ended] of empList) {
    rec(ids.emp[k], 'employee', { name, phone, number, group, ended: ended || null }, 100)
  }

  // Requests
  const req = (key, name, phone, lines, status, opts = {}) => {
    const { employee, issued = {}, days, closedDays } = opts
    const data = { name, phone, signature: name, lines: lines.map(([code, quantity]) => ({ item: sku[code], quantity })), status, issued }
    if (employee) data.employee = ids.emp[employee]
    rec(ids.request[key], 'request', data, days, closedDays ?? null, closedDays ?? days)
  }
  req('jordan', 'Jordan Avery', '780-555-0142', [['UNI-LSS-M', 2], ['UNI-SWT-L', 1], ['UNI-TQE-OS', 1]], 'pending', { days: 3.67 })
  req('sam', 'Sam Okoro', '780-555-0121', [['UNI-JKT-L', 1], ['UNI-TIE-OS', 1]], 'pending', { days: 2.5 })
  req('priya', 'Priya Nair', '780-555-0106', [['UNI-LSS-S', 1], ['UNI-CAP-OS', 1]], 'pending', { days: 2 })
  req('marcus', 'Marcus Bell', '780-555-0122', [['UNI-LSS-2XL', 2], ['UNI-TQE-OS', 1]], 'pending', { days: 1 })
  req('lee', 'Lee Park', '780-555-0103', [['UNI-TIE-OS', 1], ['UNI-TQE-OS', 1]], 'approved', { employee: 'lee', days: 6 })
  req('taylor', 'Taylor Brooks', '780-555-0109', [['UNI-LSS-XL', 2], ['UNI-SWT-XL', 1]], 'approved', { employee: 'taylor', days: 5 })
  req('riley', 'Riley Chen', '780-555-0105', [['UNI-LSS-L', 2], ['UNI-TQE-OS', 1], ['UNI-JKT-M', 1]], 'partial',
    { employee: 'riley', issued: { [sku['UNI-LSS-L']]: 2 }, days: 8 })
  req('dev', 'Dev Patel', '780-555-0108', [['UNI-LSS-M', 2], ['UNI-TQE-OS', 1]], 'issued',
    { employee: 'dev', issued: { [sku['UNI-LSS-M']]: 2, [sku['UNI-TQE-OS']]: 1 }, days: 22, closedDays: 20 })
  req('ana', 'Ana Silva', '780-555-0107', [['UNI-JKT-L', 1], ['UNI-TIE-OS', 1]], 'issued',
    { employee: 'ana', issued: { [sku['UNI-JKT-L']]: 1, [sku['UNI-TIE-OS']]: 1 }, days: 20, closedDays: 18 })
  req('casey', 'Casey Moreno', '780-555-0110', [['UNI-LSS-S', 2], ['UNI-CAP-OS', 1]], 'issued',
    { employee: 'casey', issued: { [sku['UNI-LSS-S']]: 2, [sku['UNI-CAP-OS']]: 1 }, days: 17, closedDays: 15 })
  req('kim', 'Kim Tran', '780-555-0104', [['UNI-SWT-L', 1]], 'issued',
    { employee: 'kim', issued: { [sku['UNI-SWT-L']]: 1 }, days: 55, closedDays: 52 })
  req('pat', 'Pat Quinn', '780-555-0123', [['UNI-JKT-XL', 1]], 'declined', { days: 12, closedDays: 11 })

  // Movements (history, kept consistent with holdings and request issued maps)
  let n = 0x2000
  const mv = (days, kind, code, quantity, o = {}) => {
    const item = typeof code === 'string' && sku[code] ? sku[code] : code
    const location = o.location || ids.mainRoom
    const employee = o.employee ? (ids.emp[o.employee] || o.employee) : null
    const details = { reason: o.reason || 'Stock movement', condition: o.condition, terms: undefined, signature: undefined, accepted: undefined, order: o.order, request: o.request ? ids.request[o.request] : undefined, asset: o.asset }
    if (kind === 'issue') {
      const person = empList.find((e) => ids.emp[e[0]] === employee)
      details.terms = ids.terms; details.signature = person ? person[1] : 'Employee'; details.accepted = true
    }
    movements.push({
      id: uid(n++), item, location, destination: o.destination || null, employee, actor: ids.manager, kind, quantity,
      details: JSON.parse(JSON.stringify(details)), created_at: at(days, o.hour ?? (n % 7)),
    })
  }
  const issue = (d, e, code, q, o = {}) => mv(d, 'issue', code, q, { employee: e, reason: o.request ? 'Uniform request' : 'New hire issue', ...o })
  // Opening stock and deliveries
  mv(60, 'receive', 'UNI-LSS-M', 30, { reason: 'Opening stock' })
  mv(60, 'receive', 'UNI-SWT-L', 20, { reason: 'Opening stock' })
  mv(60, 'receive', 'UNI-JKT-XL', 6, { reason: 'Opening stock' })
  mv(58, 'receive', 'UNI-TQE-OS', 20, { reason: 'Supplier delivery', location: ids.shelfB })
  mv(58, 'receive', 'UNI-TIE-OS', 10, { reason: 'Supplier delivery', location: ids.bin2 })
  mv(58, 'receive', 'UNI-CAP-OS', 12, { reason: 'Supplier delivery', location: ids.bin4 })
  mv(58, 'receive', 'UNI-LSS-L', 24, { reason: 'Supplier delivery' })
  mv(55, 'receive', 'UNI-SWT-4XL', 4, { reason: 'Supplier delivery' })
  mv(55, 'receive', ids.radioHandset, 1, { reason: 'Supplier delivery', asset: ids.asset1 })
  mv(55, 'receive', ids.radioHandset, 1, { reason: 'Supplier delivery', asset: ids.asset2 })
  mv(54, 'receive', ids.radio, 8, { reason: 'Supplier delivery' })
  mv(54, 'receive', ids.dutyBelt, 14, { reason: 'Supplier delivery', location: ids.shelfC })
  // Older issues
  issue(80, 'jAvery', 'UNI-LSS-XL', 1)
  issue(50, 'jordan', 'UNI-TQE-OS', 1, { location: ids.shelfB })
  issue(46, 'lee', 'UNI-LSS-M', 2)
  issue(45, 'mina', 'UNI-LSS-M', 2)
  issue(47, 'taylor', 'UNI-LSS-XL', 2)
  issue(45, 'priya', 'UNI-LSS-M', 2)
  issue(44, 'ana', 'UNI-SWT-M', 1)
  issue(44, 'eli', 'UNI-JKT-L', 1)
  issue(44, 'harper', 'UNI-LSS-L', 2)
  issue(43, 'noor', 'UNI-SWT-M', 1)
  // Kim Tran (ended, still holds items)
  issue(52, 'kim', 'UNI-LSS-L', 2)
  issue(52, 'kim', 'UNI-SWT-L', 1, { request: 'kim' })
  issue(52, 'kim', 'UNI-JKT-L', 1)
  // Returns that explain inspection stock
  issue(40, 'morgan', 'UNI-SWT-L', 1)
  issue(38, 'quinn', 'UNI-SWT-L', 2)
  mv(12, 'return', 'UNI-SWT-L', 1, { employee: 'morgan', location: ids.shelfB, reason: 'Replacement needed', condition: 'Worn cuffs, needs inspection' })
  mv(9, 'return', 'UNI-SWT-L', 2, { employee: 'quinn', location: ids.shelfB, reason: 'Worn', condition: 'Pilling, needs inspection' })
  issue(35, 'harper', 'UNI-JKT-XL', 1, { location: ids.shelfB })
  mv(6, 'return', 'UNI-JKT-XL', 1, { employee: 'harper', location: ids.shelfB, reason: 'Replacement needed', condition: 'Zipper sticks' })
  issue(30, 'noor', 'UNI-SWT-4XL', 1)
  mv(5, 'return', 'UNI-SWT-4XL', 1, { employee: 'noor', location: ids.bin2, reason: 'Replacement needed', condition: 'Wrong size' })
  issue(33, 'eli', 'UNI-CAP-OS', 2, { location: ids.bin4 })
  mv(4, 'return', 'UNI-CAP-OS', 2, { employee: 'eli', location: ids.bin4, reason: 'Worn', condition: 'Sweat-stained, needs inspection' })
  // Lost / damaged
  issue(28, 'mina', 'UNI-TIE-OS', 1, { location: ids.bin2 })
  mv(14, 'lost', 'UNI-TIE-OS', 1, { employee: 'mina', location: ids.bin2, reason: 'Replacement needed', condition: 'Lost on shift' })
  issue(27, 'dev', 'UNI-LSS-M', 1)
  mv(10, 'damaged', 'UNI-LSS-M', 1, { employee: 'dev', reason: 'Worn', condition: 'Torn seam' })
  // Request-linked issues (match issued maps)
  issue(20, 'dev', 'UNI-LSS-M', 2, { request: 'dev' })
  issue(20, 'dev', 'UNI-TQE-OS', 1, { request: 'dev', location: ids.shelfB })
  issue(18, 'ana', 'UNI-JKT-L', 1, { request: 'ana' })
  issue(18, 'ana', 'UNI-TIE-OS', 1, { request: 'ana', location: ids.bin2 })
  issue(15, 'casey', 'UNI-LSS-S', 2, { request: 'casey' })
  issue(15, 'casey', 'UNI-CAP-OS', 1, { request: 'casey', location: ids.bin4 })
  issue(3, 'riley', 'UNI-LSS-L', 2, { request: 'riley' })
  // Transfers
  mv(20, 'transfer', 'UNI-LSS-M', 4, { destination: ids.shelfB, reason: 'Restock shelf' })
  mv(19, 'transfer', 'UNI-TQE-OS', 6, { location: ids.shelfC, destination: ids.shelfB, reason: 'Restock shelf' })
  mv(16, 'transfer', ids.dutyBelt, 2, { location: ids.shelfC, destination: ids.northGate, employee: ids.emp.jordan, reason: 'Guard assignment' })
  mv(13, 'transfer', ids.radio, 2, { destination: ids.riverside, reason: 'Shared site stock' })
  // Consumption and adjustments
  mv(22, 'consume', 'UNI-TIE-OS', 2, { location: ids.bin2, reason: 'Worn' })
  mv(21, 'consume', 'UNI-LSS-S', 1, { reason: 'Worn' })
  mv(25, 'increase', 'UNI-LSS-XL', 2, { reason: 'Stock count correction' })
  mv(21, 'decrease', 'UNI-JKT-5XL', 1, { reason: 'Stock count correction' })
  mv(7, 'consume', ids.radio, 1, { reason: 'Worn' })
  mv(2, 'receive', 'UNI-LSS-M', 6, { reason: 'Supplier delivery', hour: 5 })
  movements.sort((a, b) => b.created_at.localeCompare(a.created_at))

  // Site checks
  const chk = (n2, site, days, version, lines, gps, reason, sup = ids.supervisor) => {
    const id = uid(0x800 + n2)
    rec(id, 'check', { id, site, version, checked: at(days), lines, gps, reason, supervisor: sup }, days)
  }
  const ok = (names) => names.map((name) => ({ name, status: 'present', notes: '' }))
  chk(1, ids.northGate, 6, 'v1', ok(['Radio', 'Duty belt', 'First-aid kit', 'Flashlight', 'Visitor log']), { lat: 53.5461, lon: -113.4938, accuracy: 12 }, '')
  chk(2, ids.northGate, 2, 'v1', [
    { name: 'Radio', status: 'present', notes: '' }, { name: 'Duty belt', status: 'present', notes: '' },
    { name: 'First-aid kit', status: 'missing', notes: 'Kit not at station; asked day shift' },
    { name: 'Flashlight', status: 'damaged', notes: 'Lens cracked' }, { name: 'Visitor log', status: 'present', notes: '' },
  ], { lat: 53.5463, lon: -113.4941, accuracy: 9 }, '')
  chk(3, ids.riverside, 4, 'v1', ok(['Radio', 'Key cabinet', 'Fire panel log', 'Flashlight']), null, 'Underground level, no GPS signal')

  records.sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  return structuredClone({ records, stock, movements })
}
