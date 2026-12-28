// Local demo server: serves dist/client and mirrors src/worker.ts in memory, with a mock of Supabase Auth.
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { resolve, sep, dirname } from 'node:path'
import { randomUUID, randomBytes } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { z } from 'zod'
import { buildDataset, roles, staffFor, ids, NOW } from '../tests/fixtures/synthetic.mjs'

const movementKinds = ['receive', 'issue', 'return', 'clear', 'discard', 'consume', 'increase', 'decrease', 'transfer', 'lost', 'damaged']
const permissionNames = ['inventory', 'people', 'approve', 'issue', 'sites', 'check', 'purchasing', 'import', 'export', 'gps', 'retention', 'admin']
const stockDelta = (kind, q) => {
  switch (kind) {
    case 'receive': case 'increase': return [q, 0]
    case 'issue': case 'consume': case 'decrease': case 'transfer': return [-q, 0]
    case 'return': return [0, q]
    case 'clear': return [q, -q]
    case 'discard': return [0, -q]
    default: return [0, 0]
  }
}
const activityTypes = { records: ['%.save', 'item.barcode_add'], stock: ['stock.%', 'count.post', 'receive.post'], requests: ['request.%'], orders: ['order.%'], access: ['staff.%'], exports: ['export.%', 'import.%'], retention: ['retention.%'], labels: ['labels.%'], notifications: ['notifications.%'], checks: ['site.check'] }
const actionMatches = (action, pats) => pats.some((x) => (x.startsWith('%') ? action.endsWith(x.slice(1)) : x.endsWith('%') ? action.startsWith(x.slice(0, -1)) : action === x))
const shortId = (prefix, id) => prefix + '-' + id.replace(/-/g, '').slice(-4).toUpperCase()
// Mirrors src/lib/orders.ts: per item, ids lower-cased; an item listed on two lines is one figure.
const orderFigures = (data) => {
  const ordered = {}, received = {}
  for (const l of data.lines ?? []) { const k = l.item.toLowerCase(); ordered[k] = (ordered[k] ?? 0) + (Number(l.quantity) || 0) }
  for (const [k, n] of Object.entries(data.received ?? {})) { const id = k.toLowerCase(); received[id] = (received[id] ?? 0) + (Number(n) || 0) }
  return { ordered, received }
}
const orderComplete = (ordered, received) => Object.entries(ordered).every(([item, q]) => (received[item] ?? 0) >= q)
// Mirrors describeChange in src/lib/activity.ts (a small JS copy: keep the two in step). Values only for item, location, manufacturer, reason and asset
// (all fields) and order (lines and status); field names for everything else. gps is never listed; plain arrays give {added, removed}.
const canon = (x) => JSON.stringify(x, (_, y) => (y && typeof y === 'object' && !Array.isArray(y) ? Object.fromEntries(Object.keys(y).sort().map((k) => [k, y[k]])) : y))
const plain = (x) => Array.isArray(x) && x.every((y) => y === null || ['string', 'number', 'boolean'].includes(typeof y))
const arrayDiff = (b, a) => ({ added: a.filter((x) => !b.includes(x)), removed: b.filter((x) => !a.includes(x)) })
const describeChange = (kind, before, after) => {
  const old = before ?? {}, fields = [...Object.keys(after), ...Object.keys(old).filter((k) => !(k in after))]
  const shows = (f) => ['item', 'location', 'manufacturer', 'reason', 'asset'].includes(kind) || (kind === 'order' && (f === 'lines' || f === 'status'))
  return fields.filter((f) => f !== 'gps' && canon(old[f]) !== canon(after[f])).map((field) => {
    if (!shows(field)) return { field }
    const b = old[field], a = after[field]
    if ((plain(b) || b === undefined) && (plain(a) || a === undefined) && (b !== undefined || a !== undefined) && (Array.isArray(b) || Array.isArray(a))) return { field, ...arrayDiff(b ?? [], a ?? []) }
    return { field, ...(b !== undefined && { before: b }), ...(a !== undefined && { after: a }) }
  }).filter((c) => !(c.added && !c.added.length && c.removed && !c.removed.length))
}
const permissions = { item: 'inventory', manufacturer: 'inventory', location: 'inventory', reason: 'inventory', asset: 'inventory', employee: 'people', site: 'sites', supplier: 'purchasing', order: 'purchasing', terms: 'admin', request: 'approve', check: 'check' }
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.map': 'application/json', '.ttf': 'font/ttf', '.wasm': 'application/wasm' }

class Fault extends Error { constructor(message, status = 400, extra = {}) { super(message); this.status = status; this.extra = extra } }
// JS copy of src/lib/scan/codes.ts (types removed).
const lengths = { ean_13: 13, ean_8: 8, upc_a: 12, upc_e: 8 }
const digits = /^\d+$/
function checkDigit(body) { let s = 0; for (let i = 0; i < body.length; i++) { const n = body.charCodeAt(body.length - 1 - i) - 48; s += i % 2 === 0 ? n * 3 : n } return (10 - s % 10) % 10 }
const validCode = (code) => checkDigit(code.slice(0, -1)) === Number(code.at(-1))
function expandUpcE(e) {
  const [d1, d2, d3, d4, d5, d6] = e.slice(1, 7)
  const body = d6 <= '2' ? d1 + d2 + d6 + '0000' + d3 + d4 + d5 : d6 === '3' ? d1 + d2 + d3 + '00000' + d4 + d5 : d6 === '4' ? d1 + d2 + d3 + d4 + '00000' + d5 : d1 + d2 + d3 + d4 + d5 + '0000' + d6
  return e[0] + body + e[7]
}
function normaliseCode(raw, format) {
  const v = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (!v) return null
  if (format && format in lengths) {
    if (!digits.test(v) || v.length !== lengths[format]) return null
    if (format === 'upc_e') { if (v[0] !== '0' && v[0] !== '1') return null; const a = expandUpcE(v); return validCode(a) ? '0' + a : null }
    if (!validCode(v)) return null
    return format === 'upc_a' ? '0' + v : v
  }
  if (digits.test(v) && (v.length === 12 || v.length === 13) && validCode(v)) return v.length === 12 ? '0' + v : v
  return v.toUpperCase()
}
const isLocationCode = (v) => /^[A-Z0-9-]{1,20}$/.test(v)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const bad = (path, msg = 'Invalid input') => { throw new Fault(`${path}: ${msg}`, 400) }
const v = {
  uuid: (x, p) => (typeof x === 'string' && UUID.test(x) ? x : bad(p, 'Invalid UUID')),
  short: (x, p) => (typeof x === 'string' && x.trim().length >= 1 && x.length <= 250 ? x.trim() : bad(p, 'Invalid string: must contain 1-250 characters')),
  blank: (x, p) => (typeof x === 'string' && x.length <= 250 ? x : bad(p, 'Invalid string: at most 250 characters')),
  bool: (x, p) => (typeof x === 'boolean' ? x : bad(p, 'Invalid input: expected boolean')),
  int: (x, p, min = 0, max = 1e9) => (Number.isInteger(x) && x >= min && x <= max ? x : bad(p, 'Invalid input: expected integer')),
  date: (x, p) => (x === null || (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x)) ? x : bad(p, 'Invalid ISO date')),
  // The worker's z.iso.datetime({ offset: true }): a date-time with Z or a +hh:mm offset.
  datetime: (x, p) => (typeof x === 'string' && z.iso.datetime({ offset: true }).safeParse(x).success ? x : bad(p, 'Invalid ISO datetime')),
  oneOf: (x, p, list) => (list.includes(x) ? x : bad(p, 'Invalid option')),
  obj: (x, p) => (x && typeof x === 'object' && !Array.isArray(x) ? x : bad(p, 'Invalid input: expected object')),
  arr: (x, p, min, max) => (Array.isArray(x) && x.length >= min && x.length <= max ? x : bad(p, 'Invalid input: expected array')),
  opt: (f) => (x, p, ...r) => (x === undefined ? undefined : f(x, p, ...r)),
}
const line = (x, p) => { v.obj(x, p); return { item: v.uuid(x.item, p + '.item'), quantity: v.int(x.quantity, p + '.quantity', 1, 1000000) } }
const schemas = {
  item: (b) => ({ name: v.short(b.name, 'name'), sku: v.short(b.sku, 'sku'), size: v.blank(b.size, 'size'), manufacturer: v.blank(b.manufacturer, 'manufacturer'), category: v.oneOf(b.category, 'category', ['uniform', 'office', 'it', 'site']), threshold: v.int(b.threshold, 'threshold', 0), requestable: v.bool(b.requestable, 'requestable'), serialized: b.serialized === undefined ? false : v.bool(b.serialized, 'serialized'), ...(b.barcodes !== undefined && { barcodes: v.arr(b.barcodes, 'barcodes', 0, 50).map((x, i) => (typeof x === 'string' && x.length <= 250 ? x : bad(`barcodes.${i}`, 'Invalid string: at most 250 characters'))) }) }),
  manufacturer: (b) => ({ name: v.short(b.name, 'name') }),
  location: (b) => ({ name: v.short(b.name, 'name'), type: v.oneOf(b.type, 'type', ['room', 'shelf', 'bin']), ...(b.code !== undefined && { code: typeof b.code === 'string' && b.code.length <= 40 ? b.code : bad('code', 'Invalid string: at most 40 characters') }) }),
  reason: (b) => ({ name: v.short(b.name, 'name') }),
  employee: (b) => ({ name: v.short(b.name, 'name'), phone: v.blank(b.phone, 'phone'), number: v.blank(b.number, 'number'), group: v.blank(b.group, 'group'), ended: v.date(b.ended, 'ended'), ...(b.position !== undefined && { position: v.oneOf(b.position, 'position', ['mobile', 'static', 'dispatcher']) }), ...(b.started !== undefined && { started: v.date(b.started, 'started') }) }),
  site: (b) => ({ name: v.short(b.name, 'name'), checklist: v.arr(b.checklist, 'checklist', 1, 100).map((x, i) => v.short(x, `checklist.${i}`)) }),
  supplier: (b) => ({ name: v.short(b.name, 'name'), email: v.blank(b.email, 'email'), phone: v.blank(b.phone, 'phone'), notes: v.blank(b.notes, 'notes') }),
  order: (b) => ({ supplier: v.uuid(b.supplier, 'supplier'), lines: v.arr(b.lines, 'lines', 1, 50).map((l, i) => line(l, `lines.${i}`)) }),
  terms: (b) => ({ body: typeof b.body === 'string' && b.body.length >= 20 && b.body.length <= 10000 ? b.body : bad('body', 'Invalid string: must contain 20-10000 characters') }),
  asset: (b) => ({ tag: v.short(b.tag, 'tag'), item: v.uuid(b.item, 'item'), serial: v.blank(b.serial, 'serial') }),
}

const base64url = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url')
function makeJwt(sub, email) {
  const now = Math.floor(Date.now() / 1000)
  return `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url({ sub, aud: 'authenticated', role: 'authenticated', email, aal: 'aal1', amr: [{ method: 'password', timestamp: now }], iat: now, exp: now + 30 * 86400, app_metadata: {}, user_metadata: {} })}.AA`
}
function decodeSub(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub } catch { return undefined }
}
const emailFor = (role) => `${role}@demo.example`

// A few entries at fixed times before the fixture NOW, so the Activity page isn't empty on first load.
function seedAudit(data) {
  const ago = (hours) => new Date(Date.parse(NOW) - hours * 3600000).toISOString()
  const cap = data.records.find((r) => r.kind === 'item' && r.data.sku === 'UNI-CAP-OS')
  const employee = data.records.find((r) => r.kind === 'employee')
  const request = data.records.find((r) => r.kind === 'request')
  const entries = [
    { actor: null, action: 'request.submitted', record: request.id, details: { created: true, changes: Object.keys(request.data).map((field) => ({ field })) }, created_at: ago(72) },
    { actor: ids.issuer, action: 'stock.receive', record: '00000000-0000-4000-8000-000000000f01', details: { item: cap.id, location: ids.mainRoom, quantity: 12 }, created_at: ago(48) },
    { actor: ids.manager, action: 'location.save', record: ids.bin2, details: { created: false, changes: [{ field: 'code' }] }, created_at: ago(60) },
    { actor: ids.manager, action: 'item.save', record: cap.id, details: { created: false, changes: [{ field: 'threshold', before: 2, after: 5 }] }, created_at: ago(24) },
    { actor: ids.manager, action: 'employee.save', record: employee.id, details: { created: false, changes: [{ field: 'group' }] }, created_at: ago(2) },
  ]
  return entries.map((e, i) => ({ id: i + 1, ...e }))
}

function freshState(role) {
  const data = buildDataset()
  const accounts = Object.keys(roles).map((r) => ({ ...staffFor(r), email: emailFor(r), active: true, auth_after: 0 }))
  return { ...data, accounts, role, commands: new Map(), audit: seedAudit(data).reverse(), holds: {}, tokens: new Map() }
}

/** Minimal parser for Cloudflare `_headers` files: path patterns (with *) followed by indented `Name: value` lines. */
function parseHeaders(text) {
  const rules = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    if (!/^\s/.test(line)) {
      const escaped = line.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
      rules.push({ pattern: new RegExp('^' + escaped + '$'), headers: {} })
      continue
    }
    const i = line.indexOf(':'); if (i > 0 && rules.length) rules.at(-1).headers[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return rules
}
function staticHeaders(rules, path, origin) {
  const out = {}
  for (const r of rules) if (r.pattern.test(path)) Object.assign(out, r.headers)
  if (out['Content-Security-Policy']) out['Content-Security-Policy'] = out['Content-Security-Policy'].replace(/https:\/\/[a-z0-9]+\.supabase\.co/g, origin).replace(/;\s*upgrade-insecure-requests/, '')
  delete out['Strict-Transport-Security']
  return out
}

export async function startDemoServer({ port = 0, root = 'dist/client', role = 'manager' } = {}) {
  const rootDir = resolve(root)
  const rules = parseHeaders(await readFile(resolve(rootDir, '_headers'), 'utf8').catch(() => ''))
  const state = freshState(role)
  const reset = () => { const keep = state.role; for (const k of Object.keys(state)) delete state[k]; Object.assign(state, freshState(keep)) }
  const setRole = (r) => { if (!roles[r]) throw new Error('Unknown role ' + r); state.role = r }
  let origin = ''

  const nowIso = () => new Date().toISOString()
  const find = (id, kind) => { const r = state.records.find((x) => x.id === id && x.kind === kind); if (!r) throw new Fault('Record not found', 404); return r }
  const add = (kind, data, id = randomUUID()) => {
    const t = nowIso()
    state.records.unshift({ id, kind, data, created_at: t, updated_at: t, closed_at: null })
    return id
  }
  const audit = (s, action, record = null, details = null) => state.audit.unshift({ id: state.audit.length + 1, actor: s?.id ?? null, action, record, details: details ?? null, created_at: nowIso() })
  const can = (s, ...p) => s.superadmin || p.some((x) => s.permissions.includes(x))
  const need = (s, ...p) => { if (!can(s, ...p)) throw new Fault('Permission required', 403) }
  const codesOf = (k, d) => {
    const out = new Set(), put = (x) => { const n = typeof x === 'string' ? normaliseCode(x) : null; if (n) out.add(n) }
    if (k === 'item') { put(d?.sku); if (Array.isArray(d?.barcodes)) d.barcodes.forEach(put) }
    if (k === 'location') put(d?.code)
    if (k === 'asset') put(d?.tag)
    return out
  }
  const assertFree = (self, values, message = (val, label) => `${val} is already used by ${label}`) => {
    for (const val of values) for (const r of state.records) if (['item', 'location', 'asset'].includes(r.kind) && r.id !== self && codesOf(r.kind, r.data).has(val)) { const label = recordLabel(r); throw new Fault(message(val, label), 409, { owner: { kind: r.kind, id: r.id, label } }) }
  }
  const siteAccess = (s, id) => can(s, 'sites') || s.sites.includes(id)
  const claim = (id, s, action) => {
    const prev = state.commands.get(id)
    if (!prev) { state.commands.set(id, { actor: s.id, action }); return true }
    if (prev.actor !== s.id || prev.action !== action) throw new Fault('Operation ID already in use', 409)
    return false
  }
  // Emulates a database transaction: roll back all mutable state when the callback throws.
  const tx = (fn) => {
    const snap = structuredClone({ records: state.records, stock: state.stock, movements: state.movements, audit: state.audit, holds: state.holds, accounts: state.accounts })
    const cmds = new Map(state.commands)
    try { return fn() } catch (e) { Object.assign(state, snap); state.commands = cmds; throw e }
  }
  const updateBalance = (item, location, a, i) => {
    if (!state.records.some((r) => r.id === location && ['location', 'site'].includes(r.kind))) throw new Fault('Invalid stock location')
    let row = state.stock.find((s) => s.item === item && s.location === location)
    if (!row) { row = { item, location, available: 0, inspection: 0 }; state.stock.push(row) }
    if (row.available + a < 0 || row.inspection + i < 0) throw new Fault('Insufficient stock', 409)
    row.available += a; row.inspection += i
  }

  const staffRow = (token) => {
    const sub = decodeSub(token)
    return (sub && state.accounts.find((a) => a.id === sub)) || state.accounts.find((a) => a.id === roles[state.role].id)
  }
  const publicStaff = (a) => ({ id: a.id, superadmin: a.superadmin, permissions: a.permissions, sites: a.sites })

  // ---- API handlers ----
  const handlers = []
  const route = (method, pattern, fn) => handlers.push({ method, re: new RegExp('^' + pattern.replace(/:[a-z]+/g, '([^/]+)') + '$'), fn })

  route('GET', '/api/config', ({ host }) => ({ url: host || origin, key: 'demo-publishable-key', turnstile: '1x00000000000000000000AA' })) // Cloudflare's public always-pass test sitekey (demo only)
  route('GET', '/api/public/catalogue', () => state.records
    .filter((r) => r.kind === 'item' && r.data.requestable === true && r.data.category === 'uniform')
    .map((r) => ({ id: r.id, name: r.data.name, size: r.data.size }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.size.localeCompare(b.size)))
  route('POST', '/api/public/requests', ({ body }) => {
    const b = v.obj(body, 'body')
    if (typeof b.phone !== 'string' || !/^[+0-9(). -]{7,25}$/.test(b.phone)) bad('phone', 'Invalid string: must match pattern')
    const data = { name: v.short(b.name, 'name'), phone: b.phone, signature: v.short(b.signature, 'signature'), lines: v.arr(b.lines, 'lines', 1, 25).map((l, i) => line(l, `lines.${i}`)) }
    v.short(b.token, 'token')
    return tx(() => {
      if (new Set(data.lines.map((l) => l.item)).size !== data.lines.length) throw new Fault('Combine duplicate item lines')
      for (const l of data.lines) { const r = find(l.item, 'item'); if (!r.data.requestable || r.data.category !== 'uniform') throw new Fault('Item is unavailable for requests') }
      const created = add('request', { ...data, status: 'pending', issued: {} })
      audit(null, 'request.submitted', created, { created: true, changes: describeChange('request', null, find(created, 'request').data) })
      return [{ id: created }, 201]
    })
  })
  route('POST', '/api/onboarding/password', () => ({ ok: true }))

  // Staff routes
  const staffRoute = (method, pattern, fn) => route(method, pattern, (ctx) => fn(ctx, ctx.staff))
  staffRoute('GET', '/api/staff/me', (c, s) => publicStaff(s))
  staffRoute('GET', '/api/staff/accounts', (c, s) => {
    if (!s.superadmin) throw new Fault('Superadmin access is required', 403)
    return [...state.accounts].sort((a, b) => a.email.localeCompare(b.email))
  })
  staffRoute('POST', '/api/staff/accounts', ({ body }, s) => {
    if (!s.superadmin) throw new Fault('Superadmin access is required', 403)
    const b = v.obj(body, 'body')
    const input = {
      id: v.opt(v.uuid)(b.id, 'id'), email: typeof b.email === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email) ? b.email : bad('email', 'Invalid email address'),
      active: v.bool(b.active, 'active'), permissions: v.arr(b.permissions, 'permissions', 0, 100).map((p, i) => v.oneOf(p, `permissions.${i}`, permissionNames)),
      sites: v.arr(b.sites, 'sites', 0, 100).map((x, i) => v.uuid(x, `sites.${i}`)),
      name: b.name === undefined ? undefined : typeof b.name === 'string' && b.name.trim().length <= 80 ? b.name.trim() : bad('name', 'Invalid string: at most 80 characters'),
    }
    if (input.id === s.id) throw new Fault('Account change is restricted', 403)
    let id = input.id, initial = null
    if (!id) {
      if (state.accounts.some((a) => a.email === input.email)) throw new Fault('Could not create staff account. Check whether that email already exists.', 409)
      id = randomUUID()
      initial = { password: randomBytes(9).toString('base64url'), expiresAt: new Date(Date.now() + 7 * 86400000).toISOString() }
    }
    const existing = state.accounts.find((a) => a.id === id)
    const before = existing && { active: existing.active, permissions: existing.permissions, sites: existing.sites, name: existing.name ?? null }
    if (existing) { if (!existing.superadmin) Object.assign(existing, { active: input.active, permissions: input.permissions, sites: input.sites }, input.name === undefined ? {} : { name: input.name || null }) }
    else state.accounts.push({ id, email: input.email, active: input.active, superadmin: false, permissions: input.permissions, sites: input.sites, name: input.name || null, auth_after: 0 })
    if (!existing?.superadmin) {
      const next = { active: input.active, permissions: input.permissions, sites: input.sites, name: input.name === undefined ? before?.name ?? null : input.name || null }
      const changes = []
      if (before?.active !== next.active) changes.push({ field: 'active', ...(before && { before: before.active }), after: next.active })
      for (const field of ['permissions', 'sites']) {
        const was = before?.[field] ?? [], added = next[field].filter((x) => !was.includes(x)), removed = was.filter((x) => !next[field].includes(x))
        if (added.length || removed.length) changes.push({ field, added, removed })
      }
      if ((before?.name ?? null) !== next.name) changes.push({ field: 'name' })
      audit(s, 'staff.access', id, { created: !existing, changes })
    }
    return initial ? { id, temporaryPassword: initial.password, expiresAt: initial.expiresAt } : { id }
  })
  staffRoute('POST', '/api/staff/accounts/:id/temporary-password', ({ params }, s) => {
    if (!s.superadmin) throw new Fault('Superadmin access is required', 403)
    const id = v.uuid(params[0], 'id')
    if (id === s.id) throw new Fault('Use the first administrator recovery procedure', 403)
    const t = state.accounts.find((a) => a.id === id && a.active)
    if (!t || t.superadmin) throw new Fault('Select an active staff account', 409)
    audit(s, 'staff.temporary_password_reissued', id)
    return { temporaryPassword: randomBytes(9).toString('base64url'), expiresAt: new Date(Date.now() + 7 * 86400000).toISOString() }
  })
  staffRoute('GET', '/api/staff/records', (c, s) => {
    const kinds = Object.entries(permissions).filter(([k, p]) => can(s, p)
      || (['item', 'location', 'terms'].includes(k) && can(s, 'issue', 'approve', 'purchasing', 'sites'))
      || (k === 'employee' && can(s, 'approve', 'issue'))
      || (k === 'request' && can(s, 'issue'))
      || (['site', 'check'].includes(k) && can(s, 'check', 'sites'))
      || (['order', 'supplier'].includes(k) && can(s, 'inventory'))).map(([k]) => k)
    const rows = state.records.filter((r) => kinds.includes(r.kind)).sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    return rows.filter((r) => r.kind === 'site' ? siteAccess(s, r.id) : r.kind === 'check' ? siteAccess(s, r.data.site) : r.kind === 'terms' && !can(s, 'admin') ? r.closed_at === null : true).map((r) => {
      if (r.kind === 'check' && !can(s, 'gps')) { const { gps, ...data } = r.data; return { ...r, data } }
      if (r.kind === 'supplier' && !can(s, 'purchasing')) { const { notes, ...data } = r.data; return { ...r, data } }
      return r
    })
  })
  staffRoute('POST', '/api/staff/records/:kind', ({ params, body }, s) => {
    const kind = params[0]
    if (!Object.hasOwn(schemas, kind)) throw new Fault('Unknown record type')
    need(s, permissions[kind])
    const b = v.obj(body, 'body')
    const rid = v.opt(v.uuid)(b.id, 'id')
    const data = schemas[kind](v.obj(b.data, 'data'))
    let barcodes, code
    if (kind === 'item' && data.barcodes !== undefined) {
      const seen = new Set()
      for (const raw of data.barcodes) { const n = normaliseCode(raw); if (!n) throw new Fault(`Barcode "${raw}" isn't valid`); seen.add(n) }
      if (seen.size > 10) throw new Fault('An item can have at most 10 barcodes')
      barcodes = [...seen]
    }
    if (kind === 'location') {
      if (data.code !== undefined) { code = normaliseCode(data.code) ?? ''; if (code && !isLocationCode(code)) throw new Fault('Location codes use 1–20 letters, numbers or dashes') }
      if (!rid && !code) throw new Fault('Add a location code')
    }
    // Edits keep a stored value when the key is missing: older app copies send records without it.
    const finish = (old) => {
      const out = { ...data }; delete out.barcodes; delete out.code
      const bc = barcodes ?? old?.barcodes, cd = code ?? old?.code
      if (kind === 'item' && bc?.length) out.barcodes = bc
      if (kind === 'location' && cd) out.code = cd
      if (kind === 'employee') {
        // Left out keeps what's stored: a copy of the app opened before these fields existed sends employees without them. started:null clears the date.
        const position = data.position ?? old?.position, started = data.started === undefined ? old?.started : data.started
        delete out.position; delete out.started
        if (position) out.position = position
        if (started) out.started = started
        if (out.started && out.ended && out.started > out.ended) throw new Fault('The employment start date must be on or before the end date.')
      }
      return out
    }
    let previous = null, saved = null
    const id = tx(() => {
      if (kind === 'terms') { for (const r of state.records) if (r.kind === 'terms' && r.closed_at === null) r.closed_at = nowIso() }
      if (kind === 'order') { find(data.supplier, 'supplier'); for (const l of data.lines) find(l.item, 'item') }
      if (kind === 'asset') { if (!find(data.item, 'item').data.serialized) throw new Fault('Select a SKU configured for individual asset tracking') }
      if (!rid) { const next = finish(); assertFree(null, [...codesOf(kind, next)]); saved = next; return add(kind, kind === 'order' ? { ...data, status: 'open' } : next) }
      if (['terms', 'asset', 'order'].includes(kind)) throw new Fault('This record cannot be edited directly')
      const cur = find(rid, kind)
      if (kind === 'item' && Boolean(cur.data.serialized) !== data.serialized) {
        if (state.stock.some((x) => x.item === rid) || state.records.some((r) => r.kind === 'asset' && r.data.item === rid)) throw new Fault('Create a separate SKU to change tracking after stock or asset records exist', 409)
      }
      previous = cur.data
      const next = finish(cur.data), before = codesOf(kind, cur.data)
      assertFree(rid, [...codesOf(kind, next)].filter((x) => !before.has(x)))
      cur.data = next; cur.updated_at = nowIso()
      saved = next
      return rid
    })
    audit(s, kind + '.save', id, { created: !rid, changes: describeChange(kind, previous, saved ?? data) })
    return { id }
  })
  staffRoute('POST', '/api/staff/items/:id/barcodes', ({ params, body }, s) => {
    need(s, 'inventory')
    const id = v.uuid(params[0], 'id'), b = v.obj(body, 'body')
    if (typeof b.code !== 'string' || b.code.length > 250) bad('code', 'Invalid string')
    const code = normaliseCode(b.code)
    if (!code) throw new Fault('Enter a barcode')
    let added = false
    tx(() => {
      const item = find(id, 'item')
      if (codesOf('item', item.data).has(code)) return
      assertFree(id, [code], (val, label) => 'Already linked to ' + label)
      if ((item.data.barcodes ?? []).length >= 10) throw new Fault('An item can have at most 10 barcodes')
      item.data = { ...item.data, barcodes: [...(item.data.barcodes ?? []), code] }; item.updated_at = nowIso()
      added = true
    })
    if (added) audit(s, 'item.barcode_add', id, { created: false, changes: [{ field: 'barcodes', added: [code], removed: [] }] })
    return { ok: true, code }
  })
  staffRoute('POST', '/api/staff/requests/:id', ({ params, body }, s) => {
    need(s, 'approve')
    const id = v.uuid(params[0], 'id'), b = v.obj(body, 'body')
    const status = v.oneOf(b.status, 'status', ['approved', 'declined']), employee = v.opt(v.uuid)(b.employee, 'employee')
    tx(() => {
      const r = find(id, 'request')
      if (r.data.status !== 'pending') throw new Fault('Request was already reviewed', 409)
      if (status === 'approved') { if (!employee) throw new Fault('Verify the employee first'); const e = find(employee, 'employee'); if (e.data.ended && String(e.data.ended) < new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton' }).format(new Date())) throw new Fault('This employee’s employment has ended. Choose a current employee.', 409) }
      r.data = { ...r.data, status, ...(employee ? { employee } : {}) }
      r.closed_at = status === 'declined' ? nowIso() : null
      r.updated_at = nowIso()
      audit(s, 'request.' + status, id)
    })
    return { ok: true }
  })
  staffRoute('GET', '/api/staff/stock', (c, s) => { need(s, 'inventory', 'issue', 'purchasing', 'sites'); return state.stock })
  staffRoute('GET', '/api/staff/movements', (c, s) => { need(s, 'inventory', 'issue'); return [...state.movements].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 500).map((m) => ({ ...m, actor_name: state.accounts.find((a) => a.id === m.actor)?.name ?? null })) })
  // Mirrors GET /api/staff/activity in worker.ts.
  const activityQuery = (q) => {
    const out = { limit: 50 }
    if (q.person !== undefined) out.person = ['public', 'system'].includes(q.person) ? q.person : v.uuid(q.person, 'person')
    if (q.type !== undefined) out.type = v.oneOf(q.type, 'type', Object.keys(activityTypes))
    if (q.record !== undefined) out.record = v.uuid(q.record, 'record').toLowerCase()
    if (q.q !== undefined) out.q = q.q.length <= 100 ? q.q.toLowerCase() : bad('q', 'Invalid string: at most 100 characters')
    for (const k of ['from', 'to']) if (q[k] !== undefined) out[k] = Date.parse(v.datetime(q[k], k))
    if (q.before !== undefined) out.before = /^\d{1,18}$/.test(q.before) ? Number(q.before) : bad('before', 'Invalid string: must match pattern')
    if (q.limit !== undefined) out.limit = v.int(Number(q.limit), 'limit', 1, 200)
    return out
  }
  const recordText = (r) => r.kind === 'item' ? [r.data.name, r.data.sku, r.data.size].filter(Boolean).join(' ') : r.kind === 'location' ? [r.data.name, r.data.code].filter(Boolean).join(' ') : r.kind === 'asset' ? r.data.tag : r.kind === 'request' ? shortId('R', r.id) : r.kind === 'order' ? shortId('PO', r.id) : ''
  const recordLabel = (r) => {
    const d = r.data, text = (x) => (typeof x === 'string' ? x : '')
    if (r.kind === 'item') return text(d.name) + (text(d.size) ? ' · ' + text(d.size) : '')
    if (r.kind === 'location') return text(d.name) + (text(d.code) ? ' (' + text(d.code) + ')' : '')
    if (r.kind === 'asset') return text(d.tag)
    if (r.kind === 'request') return shortId('R', r.id)
    if (r.kind === 'order') return shortId('PO', r.id)
    if (r.kind === 'employee') return 'Employee ' + shortId('E', r.id)
    if (['manufacturer', 'reason', 'supplier', 'site'].includes(r.kind)) return text(d.name)
    if (r.kind === 'terms') return 'Terms of issue'
    if (r.kind === 'check') return 'Site check'
    return 'Removed record'
  }
  staffRoute('GET', '/api/staff/activity', ({ query }, s) => {
    const p = activityQuery(query), admin = can(s, 'admin')
    if (!admin) {
      const r = p.record && can(s, 'inventory') ? state.records.find((x) => x.id === p.record) : undefined
      if (!r || !['item', 'location', 'asset'].includes(r.kind)) throw new Fault('Permission required', 403)
    }
    const view = (a) => {
      const m = state.movements.find((x) => x.id === a.record), isUuid = (x) => typeof x === 'string' && UUID.test(x)
      const item = a.action.startsWith('stock.') ? (isUuid(a.details?.item) ? a.details.item : m?.item ?? null) : null
      const tid = a.action.startsWith('stock.') ? item : m ? m.item : a.record
      return { a, m, item, t: tid && state.records.find((x) => x.id === tid), actor: a.actor && state.accounts.find((x) => x.id === a.actor) }
    }
    const rows = state.audit.map(view).filter(({ a, m, item, t, actor }) => {
      if (p.person === 'public') { if (a.actor || a.action !== 'request.submitted') return false }
      else if (p.person === 'system') { if (a.actor || a.action !== 'retention.run') return false }
      else if (p.person && a.actor !== p.person) return false
      if (p.type && !actionMatches(a.action, activityTypes[p.type])) return false
      if (p.record && !(a.record === p.record || [a.details?.item, a.details?.location, a.details?.destination, a.details?.asset?.toLowerCase()].includes(p.record) || a.details?.lines?.some((l) => l.item === p.record || l.location === p.record)
        || (!a.details && a.action.startsWith('stock.') && m && [m.item, m.location, m.destination].includes(p.record)))) return false
      if (p.q && ![actor?.name, t ? recordText(t) : '', admin ? actor?.email : '', a.details?.reference].some((x) => (x ?? '').toLowerCase().includes(p.q))) return false
      const at = Date.parse(a.created_at)
      return !(p.from !== undefined && at < p.from) && !(p.to !== undefined && at >= p.to) && !(p.before !== undefined && a.id >= p.before)
    }).sort((x, y) => y.a.id - x.a.id).slice(0, p.limit)
    const entries = rows.map(({ a, item, t, actor }) => {
      const rid = item ?? a.record, due = new Date(a.created_at)
      // Postgres `+ interval '1 year'` maps 29 February to 28 February; setUTCFullYear alone would give 1 March.
      if (due.getUTCMonth() === 1 && due.getUTCDate() === 29) due.setUTCDate(28)
      due.setUTCFullYear(due.getUTCFullYear() + 1)
      // A staff.* entry's record is a staff account: its name, else (admins only) its email.
      const ts = a.action.startsWith('staff.') && a.record ? state.accounts.find((x) => x.id === a.record) : undefined
      const staffRecord = ts ? { id: ts.id, kind: 'staff', label: ts.name || (admin && ts.email) || 'Staff account' } : { id: a.record, kind: null, label: 'Removed account' }
      return {
        id: String(a.id), at: new Date(a.created_at).toISOString(),
        actor: a.actor ? { id: a.actor, name: actor?.name ?? null, ...(admin && { email: actor?.email }) } : { kind: a.action === 'request.submitted' ? 'public' : 'system' },
        action: a.action, record: t ? { id: t.id, kind: t.kind, label: recordLabel(t) } : a.action.startsWith('staff.') && a.record ? staffRecord : rid ? { id: rid, kind: null, label: 'Removed record' } : null,
        details: a.details, hold: Boolean(state.holds[a.id + ':audit']), removableFrom: due.toISOString(),
      }
    })
    return { entries, next: entries.length === p.limit ? entries.at(-1).id : null }
  })
  // Mirrors GET /api/staff/holdings in worker.ts: issued minus returned, lost and damaged over the full history.
  staffRoute('GET', '/api/staff/holdings', (c, s) => {
    need(s, 'inventory', 'issue')
    const totals = new Map()
    for (const m of state.movements) {
      if (!m.employee || !['issue', 'return', 'lost', 'damaged'].includes(m.kind)) continue
      const key = m.employee + '|' + m.item, t = totals.get(key) || { employee: m.employee, item: m.item, quantity: 0, since: null }
      t.quantity += m.kind === 'issue' ? m.quantity : -m.quantity
      if (m.kind === 'issue' && (!t.since || m.created_at < t.since)) t.since = m.created_at
      totals.set(key, t)
    }
    return [...totals.values()].filter((t) => t.quantity > 0)
  })
  staffRoute('POST', '/api/staff/movements', ({ body }, s) => {
    const raw = v.obj(body, 'body')
    const b = {
      id: v.uuid(raw.id, 'id'), item: v.uuid(raw.item, 'item'), location: v.uuid(raw.location, 'location'),
      destination: v.opt(v.uuid)(raw.destination, 'destination'), employee: v.opt(v.uuid)(raw.employee, 'employee'), request: v.opt(v.uuid)(raw.request, 'request'),
      order: v.opt(v.uuid)(raw.order, 'order'), asset: v.opt(v.uuid)(raw.asset, 'asset'), kind: v.oneOf(raw.kind, 'kind', movementKinds),
      quantity: v.int(raw.quantity, 'quantity', 1, 1000000), reason: v.short(raw.reason, 'reason'), condition: v.opt(v.blank)(raw.condition, 'condition'),
      signature: v.opt(v.short)(raw.signature, 'signature'), terms: v.opt(v.uuid)(raw.terms, 'terms'), accepted: v.opt(v.bool)(raw.accepted, 'accepted'),
    }
    if (b.order && b.kind !== 'receive') throw new Fault('Purchase orders only accept receipts')
    const employeeKinds = ['issue', 'return', 'lost', 'damaged']
    need(s, ...(b.order ? ['purchasing', 'inventory'] : [employeeKinds.includes(b.kind) ? 'issue' : 'inventory']))
    tx(() => {
      if (!claim(b.id, s, 'movement')) return
      const sk = find(b.item, 'item')
      if (Boolean(sk.data.serialized) !== Boolean(b.asset)) throw new Fault(sk.data.serialized ? 'Select a serialized asset for this SKU' : 'This SKU is tracked by quantity')
      if (employeeKinds.includes(b.kind) && !b.employee) throw new Fault('Select an employee')
      if (b.employee) find(b.employee, 'employee')
      if (b.kind === 'issue') {
        if (!b.accepted || !b.signature || !b.terms) throw new Fault('Employee acknowledgement is required')
        if (find(b.terms, 'terms').closed_at) throw new Fault('Reload current terms', 409)
      }
      if (['return', 'lost', 'damaged'].includes(b.kind)) {
        if (!b.condition) throw new Fault('Record the condition')
        const outstanding = state.movements.filter((m) => m.employee === b.employee && m.item === b.item && ['issue', 'return', 'lost', 'damaged'].includes(m.kind))
          .reduce((sum, m) => sum + (m.kind === 'issue' ? m.quantity : -m.quantity), 0)
        if (outstanding < b.quantity) throw new Fault('Quantity exceeds outstanding items', 409)
      }
      if (b.request) {
        const r = find(b.request, 'request')
        if (b.kind !== 'issue' || !['approved', 'partial'].includes(r.data.status) || r.data.employee !== b.employee) throw new Fault('Request cannot be issued', 409)
        const issued = { ...r.data.issued, [b.item]: (r.data.issued?.[b.item] ?? 0) + b.quantity }
        if (!r.data.lines.some((l) => l.item === b.item && issued[b.item] <= l.quantity)) throw new Fault('Quantity exceeds request', 409)
        const done = r.data.lines.every((l) => issued[l.item] === l.quantity)
        r.data = { ...r.data, issued, status: done ? 'issued' : 'partial' }
        r.closed_at = done ? nowIso() : null
        r.updated_at = nowIso()
      }
      if (b.order) {
        const r = find(b.order, 'order')
        if (b.kind !== 'receive' || r.closed_at) throw new Fault('Order cannot be received', 409)
        const { ordered, received } = orderFigures(r.data), item = b.item.toLowerCase()
        received[item] = (received[item] ?? 0) + b.quantity
        if (received[item] > (ordered[item] ?? 0)) throw new Fault('Quantity exceeds order', 409)
        const done = orderComplete(ordered, received)
        r.data = { ...r.data, received, status: done ? 'received' : 'partial' }
        r.closed_at = done ? nowIso() : null
        r.updated_at = nowIso()
      }
      if (b.asset) {
        const asset = find(b.asset, 'asset')
        const status = { receive: 'available', issue: 'assigned', return: 'inspection', clear: 'available', discard: 'disposed', lost: 'lost', damaged: 'damaged', transfer: 'available' }[b.kind]
        if (!status || asset.data.item !== b.item || b.quantity !== 1) throw new Fault('Invalid asset movement')
        const old = asset.data.status
        const valid = b.kind === 'receive' ? !old : ['issue', 'transfer'].includes(b.kind) ? old === 'available' && asset.data.location === b.location
          : ['clear', 'discard'].includes(b.kind) ? old === 'inspection' && asset.data.location === b.location : old === 'assigned' && asset.data.employee === b.employee
        if (!valid) throw new Fault('Asset is unavailable for this action', 409)
        asset.data = { ...asset.data, status, location: b.kind === 'transfer' ? b.destination : b.location, employee: b.kind === 'issue' ? b.employee : null }
        asset.updated_at = nowIso()
      }
      const [a, i] = stockDelta(b.kind, b.quantity)
      if (b.kind === 'transfer') {
        if (!b.destination || b.destination === b.location) throw new Fault('Choose a different destination')
        for (const loc of [b.location, b.destination].sort()) updateBalance(b.item, loc, loc === b.location ? a : -a, 0)
      } else updateBalance(b.item, b.location, a, i)
      const details = JSON.parse(JSON.stringify({ reason: b.reason, condition: b.condition, terms: b.terms, signature: b.signature, accepted: b.accepted, order: b.order, request: b.request, asset: b.asset }))
      state.movements.unshift({ id: b.id, item: b.item, location: b.location, destination: b.destination ?? null, employee: b.employee ?? null, actor: s.id, kind: b.kind, quantity: b.quantity, details, created_at: nowIso() })
      audit(s, 'stock.' + b.kind, b.id, JSON.parse(JSON.stringify({ item: b.item.toLowerCase(), location: b.location.toLowerCase(), destination: b.destination?.toLowerCase(), quantity: b.quantity, request: b.request, order: b.order, asset: b.asset?.toLowerCase() })))
    })
    return { ok: true }
  })
  // Mirrors postCount in src/worker.ts.
  const postCount = (raw, s) => {
    const b = {
      id: v.uuid(raw.id, 'id').toLowerCase(), kind: 'count', location: v.uuid(raw.location, 'location').toLowerCase(), startedAt: v.datetime(raw.startedAt, 'startedAt'),
      lines: v.arr(raw.lines, 'lines', 1, 500).map((l, i) => { v.obj(l, `lines.${i}`); return { id: v.uuid(l.id, `lines.${i}.id`).toLowerCase(), item: v.uuid(l.item, `lines.${i}.item`).toLowerCase(), counted: v.int(l.counted, `lines.${i}.counted`, 0, 1000000), expected: v.int(l.expected, `lines.${i}.expected`, 0, 1000000) } }),
    }
    need(s, 'inventory')
    if (new Set(b.lines.map((l) => l.item.toLowerCase())).size < b.lines.length || new Set(b.lines.map((l) => l.id.toLowerCase())).size < b.lines.length) throw new Fault('Each item can appear once in a count')
    return tx(() => {
      if (!claim(b.id, s, 'count')) {
        const entry = state.audit.find((a) => a.action === 'count.post' && a.details?.list === b.id)
        const order = (entry?.details.lines ?? []).map((l) => l.item)
        const posted = state.movements.filter((m) => m.details?.list === b.id)
          .map((m) => ({ id: m.id, item: m.item, kind: m.kind, quantity: m.quantity, reason: m.details.reason, before: m.details.before, counted: m.details.counted }))
          .sort((x, y) => order.indexOf(x.item) - order.indexOf(y.item))
        return { replayed: true, posted, unchanged: entry?.details.unchanged ?? 0 }
      }
      const place = state.records.find((r) => r.id === b.location)
      if (place?.kind === 'site') throw new Fault('Sites are counted with the movement form')
      if (place?.kind !== 'location') throw new Fault('Record not found', 404)
      for (const l of [...b.lines].sort((x, y) => (x.item < y.item ? -1 : x.item > y.item ? 1 : 0))) {
        const sku = find(l.item, 'item')
        if (sku.data.serialized) throw new Fault(`${sku.data.name} is tracked as individual assets, so it can't be counted here`)
      }
      const touches = (m, item) => m.item === item && (m.location === b.location || m.destination === b.location)
      const conflicts = []
      for (const l of b.lines) {
        const now = state.stock.find((r) => r.item === l.item && r.location === b.location)?.available ?? 0
        if (now === l.expected) continue
        const last = state.movements.find((m) => touches(m, l.item))
        conflicts.push({ line: l.id, item: l.item, expected: l.expected, now, ...(last && { last: { kind: last.kind, quantity: last.quantity, at: last.created_at } }) })
      }
      if (conflicts.length) throw new Fault('Stock changed while you were counting. Nothing was posted.', 409, { conflicts })
      const posted = []
      for (const l of b.lines) {
        const diff = l.counted - l.expected
        if (!diff) continue
        const kind = diff > 0 ? 'increase' : 'decrease', quantity = Math.abs(diff)
        const reason = state.movements.some((m) => touches(m, l.item)) ? 'Stock count' : 'Opening count'
        updateBalance(l.item, b.location, ...stockDelta(kind, quantity))
        state.movements.unshift({ id: l.id, item: l.item, location: b.location, destination: null, employee: null, actor: s.id, kind, quantity, details: { reason, list: b.id, before: l.expected, counted: l.counted }, created_at: nowIso() })
        posted.push({ id: l.id, item: l.item.toLowerCase(), kind, quantity, reason, before: l.expected, counted: l.counted })
      }
      const unchanged = b.lines.length - posted.length
      audit(s, 'count.post', b.location, { list: b.id, location: b.location.toLowerCase(), startedAt: b.startedAt, increases: posted.filter((p) => p.kind === 'increase').length, decreases: posted.filter((p) => p.kind === 'decrease').length, unchanged, lines: b.lines.map((l) => ({ item: l.item.toLowerCase(), before: l.expected, counted: l.counted })) })
      return { ok: true, posted, unchanged }
    })
  }
  // Mirrors postReceive in src/worker.ts.
  const postReceive = (raw, s) => {
    const reference = raw.reference === undefined ? undefined : typeof raw.reference === 'string' && raw.reference.trim().length <= 40 ? raw.reference.trim() : bad('reference', 'Too big: expected string to have <=40 characters')
    const b = {
      id: v.uuid(raw.id, 'id').toLowerCase(), order: v.opt(v.uuid)(raw.order, 'order')?.toLowerCase(), reference: reference || undefined,
      lines: v.arr(raw.lines, 'lines', 1, 500).map((l, i) => { v.obj(l, `lines.${i}`); return { id: v.uuid(l.id, `lines.${i}.id`).toLowerCase(), item: v.uuid(l.item, `lines.${i}.item`).toLowerCase(), location: v.uuid(l.location, `lines.${i}.location`).toLowerCase(), quantity: v.int(l.quantity, `lines.${i}.quantity`, 1, 1000000) } }),
    }
    if (!b.order && !can(s, 'inventory')) throw new Fault('Receiving without a purchase order needs the inventory permission', 403)
    if (new Set(b.lines.map((l) => l.id)).size < b.lines.length || new Set(b.lines.map((l) => l.item + ' ' + l.location)).size < b.lines.length) throw new Fault('Each item can appear once per bin')
    const orderState = (id) => { const r = state.records.find((x) => x.id === id && x.kind === 'order'); return { id, status: String(r?.data.status ?? 'open'), received: orderFigures(r?.data ?? { lines: [] }).received } }
    const byItemThenPlace = (x, y) => (x.item < y.item ? -1 : x.item > y.item ? 1 : x.location < y.location ? -1 : x.location > y.location ? 1 : 0)
    return tx(() => {
      if (!claim(b.id, s, 'receive')) {
        const entry = state.audit.find((a) => a.action === 'receive.post' && a.details?.list === b.id)
        const at = (entry?.details.lines ?? []).map((l) => l.item + ' ' + l.location)
        const posted = state.movements.filter((m) => m.details?.list === b.id).map((m) => ({ id: m.id, item: m.item, location: m.location, quantity: m.quantity }))
          .sort((x, y) => at.indexOf(x.item + ' ' + x.location) - at.indexOf(y.item + ' ' + y.location))
        return { replayed: true, posted, ...(b.order ? { order: orderState(b.order) } : {}) }
      }
      for (const place of new Set(b.lines.map((l) => l.location))) {
        const r = state.records.find((x) => x.id === place)
        if (r?.kind === 'site') throw new Fault('Deliveries to a site are recorded with the movement form')
        if (r?.kind !== 'location') throw new Fault('Record not found', 404)
      }
      const names = new Map()
      for (const item of [...new Set(b.lines.map((l) => l.item))].sort()) {
        const sku = find(item, 'item')
        if (sku.data.serialized) throw new Fault(`${sku.data.name} is tracked as individual assets, so it can't be received here`)
        names.set(item, String(sku.data.name))
      }
      let reason = 'Delivery received', order
      if (b.order) {
        const r = find(b.order, 'order'), number = shortId('PO', r.id)
        if (r.closed_at) throw new Fault(`${number} is closed. Nothing was posted.`, 409, { code: 'order_closed' })
        const { ordered, received } = orderFigures(r.data)
        for (const [item, name] of names) if (!ordered[item]) throw new Fault(`${name} isn't on ${number}`)
        const next = { ...received }
        for (const l of b.lines) next[l.item] = (next[l.item] ?? 0) + l.quantity
        if ([...names.keys()].some((item) => next[item] > ordered[item])) throw new Fault(`More than is still to come on ${number}. Nothing was posted.`, 409, { code: 'over_receipt', received })
        const done = orderComplete(ordered, next), status = done ? 'received' : 'partial'
        r.data = { ...r.data, received: next, status }
        r.closed_at = done ? nowIso() : null
        r.updated_at = nowIso()
        reason = number; order = { id: b.order, status, received: next }
      }
      for (const l of [...b.lines].sort(byItemThenPlace)) {
        updateBalance(l.item, l.location, ...stockDelta('receive', l.quantity))
        state.movements.unshift({ id: l.id, item: l.item, location: l.location, destination: null, employee: null, actor: s.id, kind: 'receive', quantity: l.quantity, details: { reason, ...(b.reference ? { reference: b.reference } : {}), list: b.id, ...(b.order ? { order: b.order } : {}) }, created_at: nowIso() })
      }
      audit(s, 'receive.post', b.order ?? null, { list: b.id, ...(b.order ? { order: b.order } : {}), ...(b.reference ? { reference: b.reference } : {}), units: b.lines.reduce((n, l) => n + l.quantity, 0), bins: new Set(b.lines.map((l) => l.location)).size, lines: b.lines.map((l) => ({ item: l.item, location: l.location, quantity: l.quantity })) })
      return { ok: true, posted: b.lines.map((l) => ({ id: l.id, item: l.item, location: l.location, quantity: l.quantity })), ...(order ? { order } : {}) }
    })
  }
  // Mirrors POST /api/staff/movements/batch in src/worker.ts: a stock count, or a delivery.
  staffRoute('POST', '/api/staff/movements/batch', ({ body }, s) => {
    need(s, 'inventory', 'purchasing')
    const raw = v.obj(body, 'body')
    return v.oneOf(raw.kind, 'kind', ['count', 'receive']) === 'count' ? postCount(raw, s) : postReceive(raw, s)
  })
  staffRoute('POST', '/api/staff/labels/printed', ({ body }, s) => {
    need(s, 'inventory', 'issue', 'purchasing', 'sites')
    const raw = v.obj(body, 'body')
    const b = {
      id: v.uuid(raw.id, 'id'), printed: v.datetime(raw.printed, 'printed'),
      labels: v.arr(raw.labels, 'labels', 1, 500).map((l, i) => ({ kind: v.oneOf(l?.kind, `labels.${i}.kind`, ['item', 'location', 'asset']), id: v.uuid(l?.id, `labels.${i}.id`).toLowerCase(), value: v.short(l?.value, `labels.${i}.value`) })),
    }
    tx(() => {
      if (!claim(b.id, s, 'labels')) return
      audit(s, 'labels.printed', b.labels.length === 1 ? b.labels[0].id : null, { count: b.labels.length, printed: b.printed, labels: b.labels })
    })
    return { ok: true }
  })
  staffRoute('POST', '/api/staff/orders/:id/cancel', ({ params }, s) => {
    need(s, 'purchasing')
    const id = v.uuid(params[0], 'id')
    tx(() => {
      const r = find(id, 'order')
      if (r.closed_at) throw new Fault('Order is closed', 409)
      r.data = { ...r.data, status: 'cancelled' }; r.closed_at = nowIso(); r.updated_at = nowIso()
      audit(s, 'order.cancel', id)
    })
    return { ok: true }
  })
  staffRoute('POST', '/api/staff/checks', ({ body }, s) => {
    need(s, 'check', 'sites')
    const r = v.obj(body, 'body')
    const gps = r.gps === null ? null : (() => {
      const g = v.obj(r.gps, 'gps')
      if (typeof g.lat !== 'number' || g.lat < -90 || g.lat > 90) bad('gps.lat'); if (typeof g.lon !== 'number' || g.lon < -180 || g.lon > 180) bad('gps.lon'); if (typeof g.accuracy !== 'number' || g.accuracy < 0) bad('gps.accuracy')
      return { lat: g.lat, lon: g.lon, accuracy: g.accuracy }
    })()
    if (r.gps === undefined) bad('gps', 'Invalid input')
    const b = {
      id: v.uuid(r.id, 'id'), site: v.uuid(r.site, 'site'), version: v.short(r.version, 'version'),
      checked: typeof r.checked === 'string' && !Number.isNaN(Date.parse(r.checked)) ? r.checked : bad('checked', 'Invalid ISO datetime'),
      lines: v.arr(r.lines, 'lines', 1, 100).map((l, i) => {
        v.obj(l, `lines.${i}`)
        const out = { name: v.short(l.name, `lines.${i}.name`), status: v.oneOf(l.status, `lines.${i}.status`, ['present', 'missing', 'damaged']), notes: v.blank(l.notes, `lines.${i}.notes`) }
        if (l.quantity !== undefined) out.quantity = v.int(l.quantity, `lines.${i}.quantity`, 0)
        return out
      }), gps, reason: v.blank(r.reason, 'reason'),
    }
    if (!siteAccess(s, b.site)) throw new Fault('Site access has changed', 403)
    if (!b.gps && !b.reason.trim()) throw new Fault('Record why location is unavailable')
    tx(() => {
      if (!claim(b.id, s, 'check')) return
      find(b.site, 'site')
      add('check', { ...b, supervisor: s.id }, b.id)
      audit(s, 'site.check', b.id)
    })
    return { ok: true }
  })
  staffRoute('GET', '/api/staff/push/key', () => ({ publicKey: undefined }))
  staffRoute('POST', '/api/staff/push/subscribe', () => { throw new Fault('Browser notifications are not configured', 503) })
  staffRoute('POST', '/api/staff/push/unsubscribe', ({ body }, s) => {
    if (!body || typeof body.endpoint !== 'string') bad('endpoint', 'Invalid URL')
    // As the worker: an entry only when this person's subscription was actually removed. (Subscribing is refused here, so the map starts empty.)
    state.pushSubscriptions ??= new Map()
    if (state.pushSubscriptions.get(body.endpoint) === s.id) { state.pushSubscriptions.delete(body.endpoint); audit(s, 'notifications.off') }
    return { ok: true }
  })

  const exportAllowed = (s, k) => {
    const mapping = { employee: ['people'], request: ['approve'], check: ['check', 'sites'], gps: ['gps'], movement: ['inventory', 'issue'], audit: ['admin'] }
    if (k === 'gps') return can(s, 'gps') && can(s, 'check', 'sites')
    return can(s, ...mapping[k])
  }
  const expiryKinds = ['employee', 'request', 'check', 'gps', 'movement', 'audit']
  const expiryEntries = () => {
    const limit = Date.parse(NOW) + 30 * 86400000
    const out = []
    for (const r of state.records) {
      if (r.kind === 'check' && r.data.gps) out.push({ id: r.id, kind: 'gps', expires: new Date(Date.parse(r.created_at) + 33 * 86400000).toISOString() })
      if (r.kind === 'request' && r.closed_at) out.push({ id: r.id, kind: 'request', expires: new Date(Date.parse(r.closed_at) + 30 * 86400000).toISOString() })
      if (r.kind === 'employee' && r.data.ended) out.push({ id: r.id, kind: 'employee', expires: new Date(Date.parse(r.data.ended) + 60 * 86400000).toISOString() })
    }
    return out.map((e) => ({ ...e, hold: Boolean(state.holds[e.id + ':' + e.kind]) })).filter((e) => Date.parse(e.expires) <= limit).sort((a, b) => a.expires.localeCompare(b.expires))
  }
  staffRoute('GET', '/api/staff/expiry', (c, s) => {
    need(s, 'retention')
    return expiryEntries().filter((e) => {
      if (!exportAllowed(s, e.kind)) return false
      if (e.kind === 'check' || e.kind === 'gps') return siteAccess(s, find(e.id, 'check').data.site)
      return true
    })
  })
  staffRoute('POST', '/api/staff/retention/hold', ({ body }, s) => {
    need(s, 'retention')
    const raw = v.obj(body, 'body')
    const b = { id: typeof raw.id === 'string' && /^[a-f0-9-]{1,40}$/i.test(raw.id) ? raw.id : bad('id', 'Invalid string'), kind: v.oneOf(raw.kind, 'kind', expiryKinds), hold: v.bool(raw.hold, 'hold') }
    if (!exportAllowed(s, b.kind)) throw new Fault('Permission required', 403)
    if (b.kind === 'check' || b.kind === 'gps') { if (!siteAccess(s, find(b.id, 'check').data.site)) throw new Fault('Site access required', 403) }
    state.holds[b.id + ':' + b.kind] = b.hold
    audit(s, b.hold ? 'retention.hold' : 'retention.release', b.kind === 'audit' ? null : b.id, { kind: b.kind, id: b.id })
    return { ok: true }
  })
  const csvCell = (value) => {
    const text = typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value)
    return '"' + (/^[\s]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
  }
  const toCsv = (rows) => ['id,kind,recorded_at,data', ...rows.map((r) => [r.id, r.kind, r.created_at, r.data].map(csvCell).join(','))].join('\r\n')
  staffRoute('POST', '/api/staff/export', ({ body }, s) => {
    need(s, 'export')
    const raw = v.obj(body, 'body')
    const b = { kind: v.oneOf(raw.kind, 'kind', expiryKinds), expiryOnly: v.bool(raw.expiryOnly, 'expiryOnly'), id: v.opt(v.uuid)(raw.id, 'id'), includeGps: v.bool(raw.includeGps, 'includeGps') }
    if (!exportAllowed(s, b.kind)) throw new Fault('Permission required', 403)
    if (b.expiryOnly) need(s, 'retention')
    if (b.includeGps) need(s, 'gps')
    const expiring = b.expiryOnly ? new Set(expiryEntries().filter((e) => e.kind === b.kind).map((e) => e.id)) : null
    let data
    if (b.kind === 'movement') data = state.movements.map((m) => ({ id: m.id, kind: 'movement', created_at: m.created_at, data: m }))
    else if (b.kind === 'audit') data = state.audit.map((a) => ({ id: String(a.id), kind: 'audit', created_at: a.created_at, data: a }))
    else data = state.records.filter((r) => r.kind === (b.kind === 'gps' ? 'check' : b.kind) && (!b.id || r.id === b.id)).map((r) => ({ id: r.id, kind: r.kind, created_at: r.created_at, data: r.data }))
    if (expiring) data = data.filter((r) => expiring.has(r.id))
    data.sort((a, b2) => b2.created_at.localeCompare(a.created_at))
    if (b.kind === 'check' || b.kind === 'gps') {
      data = data.filter((r) => siteAccess(s, r.data.site)).flatMap((r) => {
        const { gps, ...report } = r.data
        if (b.kind === 'gps') return gps ? [{ ...r, kind: 'gps', data: { site: report.site, checked: report.checked, gps } }] : []
        return [{ ...r, data: b.includeGps ? { ...report, gps } : report }]
      })
    }
    audit(s, 'export.' + b.kind, b.id ?? null, { expiryOnly: b.expiryOnly, includeGps: b.includeGps, record: b.id ?? null, rows: data.length })
    return { filename: 'guardium-' + b.kind + '.csv', csv: toCsv(data), records: b.id ? data : undefined }
  })
  staffRoute('POST', '/api/staff/import/employees', ({ body }, s) => {
    need(s, 'import', 'admin')
    const raw = v.obj(body, 'body')
    if (typeof raw.batch !== 'string' || !/^[a-f0-9]{64}$/.test(raw.batch)) bad('batch', 'Invalid string')
    const entries = v.arr(raw.entries, 'entries', 1, 250).map((e, i) => ({ row: v.int(e.row, `entries.${i}.row`, 1), name: v.short(e.name, `entries.${i}.name`), phone: v.blank(e.phone, `entries.${i}.phone`), section: v.short(e.section, `entries.${i}.section`) }))
    const digits = (x) => String(x ?? '').replace(/[^0-9]/g, '')
    const count = tx(() => {
      state.importRows ??= new Set()
      let n = 0
      for (const e of entries) {
        const key = raw.batch + ':' + e.row
        if (state.importRows.has(key)) continue
        state.importRows.add(key)
        if (state.records.some((r) => r.kind === 'employee' && (r.data.name.toLowerCase() === e.name.toLowerCase() || (e.phone !== '' && digits(r.data.phone) === digits(e.phone))))) throw new Fault('Resolve possible employee duplicate on row ' + e.row, 409)
        add('employee', { name: e.name, phone: e.phone, number: '', group: e.section, ended: null }); n++
      }
      audit(s, 'import.employees', null, { rows: n })
      return n
    })
    return { count }
  })

  // ---- Mock Supabase auth ----
  const userFor = (sub) => {
    const acc = state.accounts.find((a) => a.id === sub) || state.accounts.find((a) => a.id === roles[state.role].id)
    const t = '2026-01-01T00:00:00Z'
    return { id: acc.id, aud: 'authenticated', role: 'authenticated', email: acc.email, email_confirmed_at: t, phone: '', confirmed_at: t, last_sign_in_at: t, app_metadata: {}, user_metadata: {}, identities: [], factors: [], created_at: t, updated_at: t, is_anonymous: false }
  }
  const sessionFor = (sub) => {
    const user = userFor(sub)
    const exp = Math.floor(Date.now() / 1000) + 30 * 86400
    return { access_token: makeJwt(user.id, user.email), token_type: 'bearer', expires_in: 30 * 86400, expires_at: exp, refresh_token: 'demo-refresh-' + user.id, user }
  }
  const bearerSub = (req) => { const m = /^Bearer (\S+)$/i.exec(req.headers.authorization || ''); return m ? decodeSub(m[1]) : undefined }

  const demoPage = (r) => {
    const sess = sessionFor(roles[r].id)
    return `<!doctype html><meta charset="utf-8"><title>Demo sign-in</title><body style="font:16px sans-serif;padding:2rem">Signing in as ${r}...<script>
const s=${JSON.stringify(sess)};const v=JSON.stringify(s);
for(const k of ['sb-127-auth-token','sb-localhost-auth-token']){try{localStorage.setItem(k,v)}catch(e){}}
location.replace('/');</script>`
  }

  const readBody = async (req) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const text = Buffer.concat(chunks).toString()
    if (!text) return undefined
    try { return JSON.parse(text) } catch { throw new Fault('Invalid JSON') }
  }
  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers })
    res.end(body === undefined ? undefined : JSON.stringify(body))
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const path = url.pathname
    try {
      if (path.startsWith('/auth/v1/')) {
        res.setHeader('Access-Control-Allow-Origin', '*')
        res.setHeader('Access-Control-Allow-Headers', '*')
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS')
        if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }
        const sub = bearerSub(req)
        if (path === '/auth/v1/token') {
          const b = (await readBody(req).catch(() => undefined)) || {}
          const refreshed = typeof b.refresh_token === 'string' && b.refresh_token.startsWith('demo-refresh-') ? b.refresh_token.slice(13) : undefined
          return send(res, 200, sessionFor(refreshed || roles[state.role].id))
        }
        if (path === '/auth/v1/logout') { res.writeHead(204); return res.end() }
        if (path === '/auth/v1/user') return send(res, 200, userFor(sub))
        return send(res, 200, {})
      }
      if (path === '/__demo') {
        const r = url.searchParams.get('role') || 'manager'
        if (!roles[r]) { res.writeHead(400); return res.end('Unknown role') }
        state.role = r
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        return res.end(demoPage(r))
      }
      if (path === '/__demo/reset') { reset(); res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); return res.end('Demo data reset') }
      if (path.startsWith('/api/')) {
        if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' }); return res.end() }
        const h = handlers.find((x) => x.method === req.method && x.re.test(path))
        if (!h) {
          if (path.startsWith('/api/staff/') && !/^Bearer \S+/i.test(req.headers.authorization || '')) throw new Fault('Sign in first', 401)
          throw new Fault('Endpoint not found', 404)
        }
        const ctx = { params: h.re.exec(path).slice(1), query: Object.fromEntries(url.searchParams), body: undefined, staff: undefined, host: req.headers.host ? 'http://' + req.headers.host : origin }
        if (path.startsWith('/api/staff/')) {
          const m = /^Bearer (\S+)$/i.exec(req.headers.authorization || '')
          if (!m) throw new Fault('Sign in first', 401)
          const acc = staffRow(m[1])
          if (!acc || !acc.active) throw new Fault('Staff access is unavailable', 403)
          ctx.staff = publicStaff(acc)
        }
        if (req.method === 'POST') ctx.body = await readBody(req)
        const out = await h.fn(ctx)
        if (Array.isArray(out) && out.length === 2 && typeof out[1] === 'number' && out[0] && !Array.isArray(out[0])) return send(res, out[1], out[0])
        return send(res, 200, out)
      }
      // Static files with SPA fallback
      const requested = resolve(rootDir, '.' + decodeURIComponent(path))
      if (requested !== rootDir && !requested.startsWith(rootDir + sep)) { res.writeHead(403); return res.end() }
      const file = await stat(requested).then((s) => (s.isFile() ? requested : resolve(rootDir, 'index.html'))).catch(() => resolve(rootDir, 'index.html'))
      const ext = file.slice(file.lastIndexOf('.')).toLowerCase()
      // Apply the production _headers rules (CSP and friends) so browser tests run under the real policy.
      // The Supabase origin is swapped for this server, which hosts the mock Auth API. upgrade-insecure-requests
      // is dropped because the demo is plain http on localhost.
      const headers = staticHeaders(rules, path, `http://${req.headers.host}`)
      res.writeHead(200, { ...headers, 'Content-Type': types[ext] || 'application/octet-stream' })
      res.end(await readFile(file))
    } catch (e) {
      if (e instanceof Fault) return send(res, e.status, { error: e.message, ...e.extra })
      console.error(e)
      send(res, 500, { error: 'Operation could not be completed' })
    }
  })
  await new Promise((r) => server.listen(port, '127.0.0.1', r))
  origin = `http://127.0.0.1:${server.address().port}`
  return { server, url: origin, state, setRole, reset }
}

// CLI
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const arg = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'client')
  const demo = await startDemoServer({ port: Number(arg('port', 0)), role: arg('role', 'manager'), root })
  console.log('Guardium demo server: ' + demo.url)
  for (const r of Object.keys(roles)) console.log(`  ${r.padEnd(10)} ${demo.url}/__demo?role=${r}`)
  console.log('  reset      ' + demo.url + '/__demo/reset')
  console.log('Public request form: ' + demo.url + '/request')
}
