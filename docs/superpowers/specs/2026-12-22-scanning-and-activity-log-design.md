# Barcode scanning and activity log: design

- **Date:** 22 December 2026
- **Status:** design approved by the owner on 22 Dec 2026. That covers the storyboard's four design sections (building blocks, screens and labels, test points, rollout) for Releases 0 to 2, and test points L1–L6 and 1–13. In this document, Release 0 is §3, Release 1 is §4 and Release 2 is §5.
- **Storyboard:** `docs/superpowers/storyboards/2026-12-22-barcode-scanning.html`, committed with this spec. Open it in a browser from a checkout where `npm install` has run, because it loads the app's fonts from `node_modules` and the logo from `public/brand`. It is not published anywhere. Frame numbers below (A1, 1.4, 2.3 and so on) refer to it.

## 1. Goal

Staff use their phones, with no extra hardware, to do these jobs:
- scan our own labels (bins and loose stock) and manufacturers' barcodes on products;
- find the item, bin or asset;
- act on it, as in a warehouse management system.

Every change anyone makes through the app is recorded with who made it, when, and what changed.

## 2. Decisions

| Topic | Decision |
|---|---|
| Hardware | Phones only. No plug-in or Bluetooth scanner. Open-source libraries. |
| What gets scanned | Our labels on bins and loose stock, plus manufacturers' barcodes on products. |
| Symbologies | Line barcodes and QR codes. Labels print a QR code, a Code 128 barcode and the readable value. |
| Jobs | All six: Look up, Receive, Issue at handover, Move, Count, Returns. They are delivered in releases. |
| Signal | Reliable but sometimes patchy. Scan lists save on the phone, and posting needs a connection. Nothing posts automatically. |
| Printing | Avery 5163 sheets from the app. The SUPVAN LP5120M is typed by hand, because it can't receive data. |
| Approach | Scan lists plus one list-posting endpoint (approach A). |
| Release order | 0 Activity log, 1 Scan and labels, 2 Count (opening stock-take), 3 Receive, 4 Issue at handover, 5 Move and Returns. Real stock isn't loaded yet, so Count comes before Receive and Issue. |
| Activity log scope | Every change made through the app, with detail. Views and look-ups are not logged. |
| Log retention | Unchanged: an entry becomes removable 1 year after creation unless it is held. Automatic retention is **not switched on yet**: `RETENTION_ENABLED` is unset, and that readiness step is unchecked. |
| Staff names | Staff accounts gain a name. History on record panels shows "by Name" to the staff who can open those panels. |
| Location names | No location hierarchy is added. A location is `{name, type}`; staff type the whole path as the name ("Inventory room · Shelf A · Bin 3"). Decided 22 Dec 2026. |
| Site stock | Stock held at client sites is counted with the existing movement form. Count works on locations only. Decided 22 Dec 2026. |
| Workflow | TDD skill (`gosavis-v2/docs/parth/matt-pocock-skills/skills/tdd/SKILL.md`) at the seams agreed below. Execution is delegated to cheaper models (section 10). |

Library choices:
- **Decoder:** `barcode-detector` (Sec-ant, MIT), a stand-in for the browser's BarcodeDetector built on the zxing-cpp WASM engine (`zxing-wasm`). Our own `decoder.ts` uses the browser's built-in BarcodeDetector where it supports the needed formats (Android and macOS Chrome) and this package everywhere else (iOS Safari, Windows, Linux).
- **Code 128 generation:** JsBarcode (MIT).
- **QR generation:** the existing `qrcode` package.

Rejected:
- html5-qrcode and zxing-js: maintenance mode.
- quagga2: line barcodes only.
- jsQR: QR only. It is today's still-photo decoder, and it is removed.
- nimiq/qr-scanner and zbar-wasm: stale, and zbar-wasm is LGPL.

## 3. Release 0: Activity log

### 3.1 Database

New file `supabase/migrations/202612220001_audit_details.sql`. The same statements also go into `supabase/initial-setup.sql`, which the API tests and fresh installs load. They must be **inserted before its `commit;`**, inside the transaction. The file ends with a summary `select` that `tests/schema.test.ts` checks as the last result, so nothing may be added after it.

```sql
alter table inventory.audit add column details jsonb;
alter table inventory.staff add column name text
  check (name is null or char_length(name) between 1 and 80);
create index audit_created_at on inventory.audit (created_at);
create index audit_actor_id on inventory.audit (actor, id desc);
create index audit_record_id on inventory.audit (record, id desc);
```

- **Additive only.** Existing rows keep `details = null`.
- **Grants:** `guardium_worker`'s grants on both tables are table-level (`202611300002_restricted_runtime.sql`), so they cover the new columns.
- **Other migrations and views:** `tests/migrations.test.ts` picks up the new file automatically. The `inventory.expiry` view is untouched.
- **Production order:** apply this migration **before** deploying Release 0. Once deployed, every save writes `details` in its own transaction, so deploying first makes saves fail until the migration is applied. Applying it fixes that immediately, and no rollback is needed.

### 3.2 Writing entries

`audit(db, staff | null, action, record | null, details?)`:
- `staff = null` means no signed-in actor. The UI shows "Public form" for `request.submitted` and "System" for `retention.run`.
- Every write route calls it **inside the same transaction as its write**. If the insert fails, the write rolls back. The push routes have no transaction today and gain one. The exceptions are listed below the table.

Action names already in use stay unchanged, for compatibility with existing exports. New actions follow the same `area.verb` style. The `record` column is the changed record's id. For the new actions it is: `request.submitted`, the request; `notifications.*`, null; `retention.run`, null; `item.barcode_add`, the item; `labels.print`, null; `count.post`, the bin (location). History for a record shows entries whose `record` is that id.

| Route or job | Action | Details | Change from today |
|---|---|---|---|
| `POST /api/public/requests` | `request.submitted` (actor null) | field names only | new: currently unlogged |
| `POST /api/onboarding/password` | `staff.initial_password` | none | unchanged (see the exception below) |
| `POST /api/staff/accounts` | `staff.access` | `created`; `permissions` and `sites` `{added, removed}`; `active` `{before, after}`; `name` changed (true/false). The email is never logged. | gains details |
| `POST /api/staff/accounts/:id/temporary-password` | `staff.temporary_password_reissued` | none | unchanged |
| `POST /api/staff/records/:kind` | `<kind>.save` | `created`, `changes` (§3.3) | **moved inside the transaction**; gains details. An edit reads the current version with `row(tx, id, kind, true)` before writing, so two saves at once can't record the wrong change. |
| `POST /api/staff/requests/:id` | `request.approved` / `request.declined` | none | unchanged |
| `POST /api/staff/movements` | `stock.<kind>` | `item`, `location`, `destination`, `quantity`, `request`, `order`, `asset`. **Never `employee`.** | gains details |
| `POST /api/staff/orders/:id/cancel` | `order.cancel` | none | unchanged |
| `POST /api/staff/checks` | `site.check` | none (GPS is never copied) | unchanged |
| `POST /api/staff/push/subscribe` / `unsubscribe` | `notifications.on` / `notifications.off` | none (the endpoint URL is not logged) | new |
| `POST /api/staff/retention/hold` | `retention.hold` / `retention.release` | `{kind, id}`. For `kind: 'audit'` the `record` column stays null, as today, and `id` holds the held entry's number. | gains details |
| `POST /api/staff/export` | `export.<kind>` | `{expiryOnly, includeGps, record, rows}` | gains details; still written before the response |
| `POST /api/staff/import/employees` | `import.employees` | `{rows}` | gains details |
| Scheduled `expire()` | `retention.run` (actor null) | counts: `{requests, checks, movements, employees, audit, gpsPurged}` | new: written in its transaction. `expire()` opens its own connection, so `audit()` must accept that connection's transaction, or the insert is written directly there. |
| Release 1: `POST /api/staff/items/:id/barcodes` | `item.barcode_add` | `{added}` | new |
| Release 1: `POST /api/staff/labels/printed` | `labels.print` | `{kind, count, values, start}` | new |
| Release 2: `POST /api/staff/movements/batch` (count) | `count.post` | `{list, location, lines:[{item, counted, before, delta, reason}]}` | new: **one entry per list**, not one per line |

Exceptions and limits, stated in the UI and the docs:
- **Sign-in account changes run in Supabase Auth first.** These are creating an account, a temporary password, and a first password. If the log write then fails, the Supabase change stands and the app shows an error. The behaviour of the first-password route is unchanged in Release 0.
- **Changes made directly in the database or in Supabase's dashboard are not captured.**
- **Exports are reads.** Their entry is written before the CSV is returned. If it can't be written, the export fails.
- Stale push subscriptions removed by the server after the push service rejects them are housekeeping and are not logged.

### 3.3 `describeChange(kind, before, after)`

A pure function in `src/lib/activity.ts`, shared by the worker and the tests. It returns `{field, before?, after?, added?, removed?}[]`.

- **Values allowlist.** Values are shown only for:
  - `item`, `location`, `manufacturer`, `reason` and `asset`, all fields;
  - `order`, the `lines` and `status` fields only.

  Every other kind gives `{field}` only: employee, request, supplier, site, terms, check, and **any kind added later**.
- **Arrays of plain values** (`barcodes`, and `permissions` and `sites` for staff access) give `{field, added, removed}`.
- **New records** (`before = null`): allowlisted kinds list each field with `after`. Other kinds list field names.
- **No change:** a save that changes nothing returns `[]`. The entry is still written, with `changes: []`.
- **GPS:** a `gps` key is never included, for any kind.
- **Staff access** uses the same rules through `describeAccess(before, after)`: permissions, sites and active as values, the name as changed or not, and never the email.

### 3.4 `GET /api/staff/activity`

**Query parameters:**
- `person`: a staff id, `public` or `system`;
- `type`: one of `records | stock | requests | orders | access | exports | retention | labels | notifications | checks`, mapped to action prefixes;
- `record`: a uuid. It matches the `record` column **or** `details->>'item'`, `details->>'location'`, `details->>'destination'`, or an entry of `details->'lines'` with that `item`. This is needed because `stock.<kind>` entries store the **movement** id in `record` (`src/worker.ts:282`) and `count.post` stores the bin, so a plain column match would miss an item's stock history;
- `q`: matches the labels shown (an item's name, SKU or size; a location's name or code; an asset's tag; an `R-` or `PO-` number) or the actor's name or email. It never matches an employee's name or a request's contents, so a search can't link a person to an entry;
- `from` and `to`: ISO dates;
- `before`: an entry id, as a cursor. `audit.id` is a bigint identity, so entries are ordered by `id desc` and the cursor is `id < before`. Paging never shows an entry twice. An id is assigned at insert, not at commit, so an entry whose transaction commits after the first page loads, with an id above that page, appears only on refresh. Ordering by `created_at` would be worse, because `now()` is the transaction's start time;
- `limit`: default 50, maximum 200.

**Response:**
```
{ entries: [{ id, at, actor: {id, name, email} | {kind: 'public'|'system'}, action,
              record: {id, kind, label} | null, details, hold, removableFrom }], next }
```
- Entries are newest first, by `id`. `from` and `to` filter on `created_at`.
- `removableFrom` is `at` plus 1 year. Retention may not be on, so the UI words it as "Can be removed from".

**Record labels:**

| Kind | Label |
|---|---|
| item | "name · size" |
| location | name, with the code if set |
| asset | tag |
| request | `R-XXXX`, from `shortId` |
| order | `PO-XXXX` |
| employee | "Employee" + `shortId('E', id)`. Never the name. |
| deleted record | "Removed record" |

**Access:**
- `admin` (or superadmin): everything, including staff emails.
- `inventory`: only with `record` set to an item, location or asset. Actors show the name only, or "a staff member" when no name is set.
- Anyone else: 403.

### 3.5 Screens

- **Activity page (A1–A3).**
  - Route `#/activity`. A nav section `{id:'activity', label:'Activity', icon:'clock', group:'Admin', visible: can(s,'admin')}` in `src/app/nav.ts`, **and** a line in the screen map in `src/workspace.tsx` (`section.id==='activity'&&<Activity/>`). The app draws each page from that map; a section without a line there renders nothing.
  - Filters: person, kind of change, date range, and search.
  - Desktop shows a table (When, Person, Action, Record, What changed) grouped by day, with Load more. The phone shows a list.
  - Action labels are readable, for example `item.save` with `created` reads "Added an item" or "Edited an item".
  - Entries from before Release 0 show who, when and which record, with "No detail recorded". Their `<kind>.save` actions can't tell a create from an edit, so they read "Saved an item" (and so on).
- **Entry panel (A2).**
  - Shows changed fields as before → after, or field names with "value hidden". It also shows the record, "Can be removed from" and the entry number.
  - **Hold entry** appears only with both the `retention` and `admin` permissions: the existing `POST /api/staff/retention/hold {kind:'audit'}` requires `retention` and then `exportAllowed(s,'audit')`, which means admin.
  - **Open record** goes to the record.
- **History on record panels (A4).** A shared component, `src/components/history.tsx`, so Release 1's bin and asset cards reuse it.
  - It replaces "Recent movements" (which shows 6 today) on the item detail panel, and on the bin and asset result cards when those arrive in Release 1. It shows the last 5 entries, merging stock movements and record changes.
  - Movements stay visible to everyone who sees them today (`canSeeMovements`: inventory or issue).
  - Record changes are added for inventory staff, via `GET /api/staff/activity?record=…&type=records&limit=5`. `type=records` (`<kind>.save` and `item.barcode_add`) keeps stock entries out, because those already come from the movements API and would otherwise show twice.
  - Each line reads "… by Name". **View all** appears for admins only and opens Activity filtered to the record.
- **Movements API.** `GET /api/staff/movements` adds `actor_name` (`staff.name`, or null) so History can show "by Name". With no name set, it shows "by a staff member".
- **Staff accounts (Settings).** A Name field (superadmin), optional, 1–80 characters, trimmed. Activity shows the email to admins until a name is set.
- **Export.** The existing audit export (`toCsv`) carries `details` inside the `data` column. `csvCell` still neutralises spreadsheet formulas.

### 3.6 Release 0 test points

| # | Seam | Proves | Where |
|---|---|---|---|
| L1 | `describeChange`, `describeAccess` | changed fields only; values only for allowlisted kinds; added and removed for arrays; names only otherwise and for unknown kinds; never `gps`; `[]` when nothing changed | unit |
| L2 | every write route | exactly one entry with actor, action, record and details. A refused call (403, 400, 409) writes no entry and no change. A failing log insert rolls the change back (forced by a test-only constraint added to the PGlite database inside the test). The public form, `retention.run` and the notification routes are logged. | API, PGlite |
| L3 | `GET /api/staff/activity` | each filter, newest first, cursor paging by id (no entry twice; an entry with an earlier `created_at` but a higher id is ordered by id), `record` finding an item's stock and count entries, `q` never matching an employee's name, labels (employees never named), admin sees all, inventory only for one item, location or asset, and gets names without emails, 403 otherwise | API, PGlite |
| L4 | retention and export | once retention runs, entries expire after 1 year and held entries survive; the export includes details; formula injection is still blocked | API. The scheduled retention job has **no tests today**. A new `tests/retention.test.ts` calls `worker.scheduled` with `RETENTION_ENABLED: 'true'` against **its own** database. The API tests' shared database holds an employee who left in 2020, which a retention run would delete. |
| L5 | Activity journeys | filter, open an entry, hidden values stay hidden, History on the item panel, View all and the Activity menu for admins only. The Activity page is added to the screen-size test (`tests/browser-devices.mjs`). | browser (Playwright) |
| L6 | route guard | enumerates the Hono app's routes (`app.routes`, Hono 4.13; `src/worker.ts` today exports only `{fetch, scheduled}`, so `app` becomes a named export), keeps those whose method is POST, PUT, PATCH or DELETE (middleware such as `app.use('/api/*')` is listed with method ALL and is excluded), and fails if any lacks an L2 case, so a new write route can't skip logging | unit |

## 4. Release 1: Scan and labels

### 4.0 Carried over from the Release 0 review

Each of these comes with a test.

- **Reordering isn't a change.** Reordering a plain list, such as barcodes, logs no change.
- **Asset History.**
  - It shows the asset's movements, found by `details.asset` on the movement, without regard to case.
  - Stock log entries store `asset` in lower case. The Activity record filter also matches `details->>'asset'`.
- **"Open record" opens every kind of record.**

  | Record | Opens |
  |---|---|
  | Item | its Catalogue panel |
  | Location or asset | its Scan result card |
  | Request | its Requests panel |
  | Order | Purchasing, which has no single-order view |
  | Employee | their People panel |

  The button shows only when the viewer can open that screen.

### 4.1 Codes

- **Item barcodes.** `item.data.barcodes: string[]`, at most 10, stored normalised.
- **Location codes.** `location.data.code: string`, stored normalised, 1–20 characters of `A–Z 0–9 -`.
  - Required for new locations.
  - On existing locations it is optional until a label is printed, and printing asks for one first.
  - The zod schemas in `src/worker.ts` must declare both fields: today undeclared fields are silently stripped.
- **Saving them.**
  - `barcodes` is stored only when the list isn't empty, and `code` only when it isn't empty.
  - On an edit, **a save that leaves out `barcodes` or `code` keeps the stored value.** Copies of the app that were already open before a deploy send records without these fields, and they must not wipe them. An empty list or an empty code clears the value.
- **`normaliseCode(raw, format?)`** in `src/lib/scan/codes.ts`:
  1. Trim, and drop control characters.
  2. For retail formats from the decoder (`ean_13`, `ean_8`, `upc_a`, `upc_e`):
     - validate the check digit, and refuse the code if it is wrong;
     - expand UPC-E (8 digits, number system 0 or 1) to UPC-A;
     - turn UPC-A into GTIN-13 with a leading 0;
     - leave EAN-8 as 8 digits.

     Any other value has no retail format: `code_128`, `code_39` and `qr_code` reads, typed values and stored values. If it is 12 or 13 digits with a valid check digit, it gets the same GTIN-13 treatment. With an invalid check digit it is kept as typed, not refused, because it may be an internal code.
  3. Everything else is uppercased.
  
  Stored SKUs, location codes, asset tags and barcodes are compared in normalised form. The file imports nothing from the browser or npm, because the worker uses it too.
- **Uniqueness.**
  - A normalised value may belong to only one thing across SKUs, location codes, asset tags and all item barcodes.
  - **When it's checked.** Only for values that are **new or changed** by a save (compared with the record's current values), and in the add-barcode endpoint.
    - Unchanged values are never re-checked, so a clash already in existing data can't block an unrelated edit such as a threshold change.
  - **How it's checked.**
    - The check runs under `pg_advisory_xact_lock(533)`. That is a new fixed key; existing keys are 511, 522 and `hashtextextended(id, 573)`.
    - Lock 533 is the transaction's first statement, before any row lock.
    - The worker compares against every item, location and asset record using the shared `normaliseCode`, not in SQL.
  - **The refusal.** A 409 with the body `{error, owner:{kind, id, label}}`. The app's `ApiError` carries `owner`.
  - **No migration.** Enforcing it in the API needs none. Two saves at the same instant are checked by hand on the real database.
- **`resolveCode(code, rows)`** in `src/lib/inventory.ts` extends `lookupCode`. It tries, in order:
  1. SKU, giving an item;
  2. location code, giving a location;
  3. asset tag, giving an asset;
  4. item barcode, giving an item;
  5. a record id from an old label, giving that record. Compare ids case-insensitively, as `lookupCode` does today: old QR codes hold a lowercase UUID, and `normaliseCode` uppercases it;
  6. an exact, case-insensitive location name, giving a location.

  If nothing matches, it returns `{kind:'unknown', code}`. Exact codes always beat a location name.
- **Repeat-read rule.** `src/lib/scan/repeat.ts` provides `createRepeatFilter({rearmMs: 1000, now})`. A code counts once while in view, and again only after `rearmMs` without being seen. A different code counts immediately.

### 4.2 Decoder and scanner

- **`src/lib/scan/decoder.ts`**
  - Formats: `qr_code`, `code_128`, `code_39`, `ean_13`, `ean_8`, `upc_a` and `upc_e`.
  - It uses the native `BarcodeDetector` when `getSupportedFormats()` covers them. Otherwise it uses the `barcode-detector` ponyfill.
  - **The WASM file is self-hosted.** Import it with Vite `?url` and call `prepareZXingModule({overrides:{locateFile}})`. The default jsDelivr CDN is blocked by `connect-src` and must not be used.
  - `public/sw.js` already caches `/assets/*` cache-first, so the engine is available offline after its first use.
- **CSP.** Add `'wasm-unsafe-eval'` to `script-src` in `public/_headers`. Nothing else is loosened.
- **`src/components/scanner.tsx`**
  - Camera view with a framing box.
  - A torch button, shown only when the track reports `torch` capability. It is likely absent on iPhones.
  - On a good read: a green frame and a short beep (Web Audio, started by the Scan tap), plus a vibration where the browser supports it.
  - On a problem: a low beep and a red message, and nothing is added.
  - **Type a code** is always available. **Take a photo** decodes a still image when live video fails.

### 4.3 Screens (frames 1.1–1.11, D1–D2)

- **Scan button in the top bar** on every page, for staff who pass `canSeeStock`. It opens `#/scan`. A route that isn't in `sections` falls back to Overview (`src/workspace.tsx`), so Scan gets a section entry with a flag that keeps it out of the menu, plus its line in the screen map.
- **The Catalogue's own scan button** keeps its job of filtering the list. It switches from a still photo to the live camera.
- **Scan page** (`src/screens/scan.tsx`): camera, Type a code, Take a photo, and Back.
- **Result cards:**
  - **Item (1.4):** today's detail panel plus a Codes section and History. Its buttons:
    - **Record a movement** (shown only to staff allowed to record movements) opens the existing movement form pre-filled with the item and the bin that holds the most of it. The Movements screen is the `Movement` form in `src/workspace.tsx`. It accepts `preset {kind, item, location, employee}` (line 131), but the screen renders it with none (line 64). It must read `item` and `location` from the route params and pass them in.
    - **Print label**.
    - **Link barcode** (inventory).
  - **Bin (1.5):** its contents, Print label and View in catalogue.
  - **Asset:** status and holder or location.
  - **Unknown code:** the app refreshes its data once, then re-resolves the code before saying "Not recognised".
    - **Link to an item (1.6, 1.7)** is for inventory staff. It searches by name, SKU or size, confirms, and then calls the add-barcode endpoint.
    - **Others (1.8)** see "Ask an inventory manager to link it" and can search. Staff without the inventory permission never load assets, so their wording says "no item or location".
    - **Offline:** it can't refresh, so it says "Couldn't check this code" instead of "Not recognised", and offers no Link.
- **Offline.** Scan follows the rule every stock page already follows.
  - It works whenever data has loaded, including after the signal drops with the app left open.
  - Opened with no signal and no data, it shows the usual offline notice.
- **Camera blocked (1.9):** typing still works, along with Take a photo and short per-platform instructions. Verify those instructions on real devices.
- **Item form (1.10):** a Manufacturer barcodes list with Add and Scan. The location form gains Location code.
- **Print labels (1.11):**
  - **Which labels:**
    - one label;
    - from Catalogue → Locations, "All locations" or "Choose…" (a checklist). The storyboard calls this "All bins", but rooms and shelves get labels too;
    - from the stock list, the items shown.
  - **Start position:** from 1 to 10.
  - **Download PDF,** with a "Print at 100% (Actual size)" hint.
  - **Locations without a code:**
    - A single location without a code asks for one first, from inventory staff. Others are told to ask an inventory manager.
    - In a bulk print, those locations are left out, with a note.
- **Desktop (D1, D2):** the same page in the normal layout, with the result in the right-hand panel at 500 px.

### 4.4 `POST /api/staff/items/:id/barcodes`

- **Body:** `{code}`. Permission: `inventory`.
- It normalises the code and takes lock 533.
  - If the code is already on this item: 200, no change, no entry.
  - If it is used anywhere else: 409 naming the owner.
  - Otherwise it appends to `barcodes` **only** (a jsonb update of that key, not a re-save of the record) and logs `item.barcode_add`.
- Beyond 10 barcodes: 400.

### 4.5 Labels (`src/lib/labels.ts`, rewritten)

**Patterns:** `labelPatterns(value)` returns `{qr: boolean[][], bars: string}`.
- `qr` comes from `QR.create(value,{errorCorrectionLevel:'M'}).modules`.
- `bars` comes from JsBarcode's object target, `encodings[].data`.
- The PDF draws both as vector rectangles.

**Sheet:** Avery 5163 on a Letter page.

| Measurement | Value |
|---|---|
| Label size | 4 × 2 in |
| Top margin | 0.5 in |
| Left margin | 0.15625 in |
| Column pitch | 4.1875 in |
| Row pitch | 2.0 in |
| Labels per sheet | 10 (2 columns × 5 rows) |

`sheetLayout(start, count)` returns the positions. The first page skips `start − 1` slots, and later pages start at slot 1.

**Label layout**, in inches from the label's top-left, following the storyboard's px ÷ 96:

| Element | Position and size |
|---|---|
| Text column | x 0.167, y 0.167, width 2.56, height 0.98 |
| Small line | bold 11.5 pt, at most 2 lines, then "…" |
| Big line | extra-bold 42 pt. It shrinks to fit the column width down to 21 pt, then wraps to 2 lines, then ends in "…". |
| QR box | 0.958 in square, including a 2-module margin; right inset 0.146, top 0.146 |
| Rule | y 1.208, 0.75 pt, side insets 0.167 |
| Bars | top 1.292, height 0.4375 in (about 11 mm) |
| Readable value | monospace 9.4 pt, centred, baseline about y 1.88, letter-spaced |

- **Bar width:** 0.5 mm per module. It narrows to fit, down to `MIN_MODULE_MM`, which defaults to 0.33 and is confirmed by the device-check test print.
- **Too long for bars:** if a value won't fit even at the minimum, the label prints the QR code and the text only, and the app warns when such a value is saved.
- **Clear space:**
  - QR: at least 4 modules from the rule and the text, and at least 4 modules plus 1.5 mm from every label edge. The extra 1.5 mm allows for the sheet shifting in the printer, which moves the label edges but not the rule or the text.
  - Bars: at least 10 modules plus 1.5 mm on each side.
- **Big line wrapping:** words wrap, and a word longer than the line breaks between characters. If a 2-line small line and a 2-line big line together overflow the column, the small line drops to one line with "…".
- **Content by kind:**

| Label | Small line | Big line | Value |
|---|---|---|---|
| Item | item name (or "Uniform", "Site item", "Office item" or "IT item" when the big line is the name) | size, or the name if the item has no size | SKU |
| Location | location name, as entered (naming a bin "Inventory room · Shelf A · Bin 3" gives the storyboard's look; there is no location hierarchy) | code | code |
| Asset | item name · Serial | tag | tag |

- **Fonts:** the approved typefaces are kept. jsPDF can embed only TTF, and the app's Archivo and IBM Plex Mono ship as woff2, so static TTFs are added: Archivo Bold (small line), Archivo ExtraBold (big line) and IBM Plex Mono Medium (value), from the fonts' official repositories, with their OFL licence files. They are imported with Vite `?url`, so they land in `/assets/` and the service worker keeps them after first use, and they load only when a PDF is made. If they can't load (a first print with no signal), the PDF falls back to Helvetica Bold and Courier, and the fit rule measures whichever font is in use.
- **Old labels:** they hold the record UUID (lowercase) and keep scanning through `resolveCode`'s case-insensitive id match.
- **Fonts confirmed:** the official repositories publish static `Archivo-Bold.ttf`, `Archivo-ExtraBold.ttf` (Omnibus-Type/Archivo) and `IBMPlexMono-Medium.ttf` (IBM/plex).
- **Logging:** Download PDF calls `POST /api/staff/labels/printed`.
  - **Request.** The body is `{id, printed, labels:[{kind, id, value}]}`, with 1–500 labels.
    - It is allowed for staff who can see stock.
    - It logs `labels.printed` with the count and the labels.
    - The entry's record is the labelled record when there is one label, and none otherwise.
    - The `id` passes through the existing replay guard (`claim`), so a resend is logged once.
  - **Offline.** It still prints. The record is queued in IndexedDB (`local('label-prints:'+staffId)`) and sent when the connection returns.
  - **Sign-out** keeps an unsent queue, as it already does for unsent site checks (`src/main.tsx`). The queue is sent the next time that person signs in on that device, and it is lost only if the browser's storage is cleared.

### 4.6 Release 1 test points

| # | Seam | Proves | Where |
|---|---|---|---|
| 1 | `normaliseCode` | UPC-A equals its EAN-13 form; UPC-E expands; a decoded retail code with a bad check digit is refused, but a typed one is kept as typed; `a-03 ` matches `A-03` | unit |
| 2 | `resolveCode` | SKU, code, tag, barcode, old UUID (including after `normaliseCode` uppercases it) and location name; exact codes beat names; unknown | unit |
| 3 | repeat filter | counts once while in view, re-arms after about 1 s, a different code counts immediately (fake clock) | unit |
| 4 | label round trip | every pattern the PDF draws reads back to its value with the real zxing engine in Node, including the longest values | unit (`npm test`) |
| 4a | label fonts | the PDF embeds Archivo and IBM Plex Mono when they load and falls back to Helvetica and Courier when they don't; every example label's big line fits its column at 21 pt or more without touching the QR box | unit |
| 5 | Avery layout | all 10 slots against Avery's published measurements; start at 4 fills 4–10, then a new page; a location without a code is refused | unit |
| 6 | add-barcode endpoint | doesn't touch other fields; 409 names the owner; adding twice is harmless; 403 without inventory; logs `item.barcode_add` | API, PGlite |
| 7 | records save | location codes and barcodes are kept; uniqueness across all code types; an edit that leaves an already-clashing value unchanged still saves | API, PGlite |
| 8 | scanner journeys | Chrome's fake camera plays a generated video of real labels (`--use-file-for-fake-video-capture`). Covers look up, link an unknown code, the no-permission fallback, the pre-filled movement, blocked camera then type a code, and no torch button. Chrome on Linux and Windows has no built-in BarcodeDetector, so this exercises the zxing engine (the iPhone path). Android's built-in reader is checked in the device check. Falls back to a scripted reader only if the videos prove flaky in CI, and the owner is told. | browser |
| 9 | decoder under the real headers | the built app on the demo server (production `_headers`): the engine starts with no CSP errors and works offline after first use. The demo server's file types gain `.wasm` (`application/wasm`) and `.ttf` (`font/ttf`). This tests the demo server, not Cloudflare, so the rollout checks the live `.wasm` response. | browser |
| 10 | screen sizes | 320–1920 px, 44 px tap targets, no sideways scroll | existing device test |

## 5. Release 2: Count (the opening stock-take first)

### 5.1 Flow (2.1–2.8)

1. **Start.** On the Scan page, the job bar starts Count. An unfinished list shows Continue or Discard (Discard asks to confirm).
2. **Scan the location label.** Any location (room, shelf or bin) can be counted; a site can't. This fetches **fresh** stock with `GET /api/staff/stock` (it returns all stock rows, and the client keeps that location's) and stores it as the starting figure. The stock the app loaded when it opened may be out of date, so it isn't used. Counting needs the inventory permission; the screen checks it, and the batch endpoint enforces it.
3. **Scan items.**
   - Each scan adds 1, and a typed quantity overrides the scans.
   - Figures on record stay hidden while counting.
   - Stock awaiting inspection is excluded, and the screen says how many are recorded.
   - An unknown barcode opens Link to an item, then counts.
   - Asset-tracked items are refused with an explanation.
   - Another bin's label asks to finish this bin first (2.4) and adds nothing.
4. **Review.**
   - For each item: counted, on record (available at the start) and the change.
   - Items on record but not scanned block Post until each is counted or confirmed as 0.
5. **Post.** It needs a connection, and it is all or nothing. A refusal highlights the line and keeps the list (2.7). Success reloads the app's data and leads to Count the next bin or Done (2.8).

**Saved list:**
- `src/lib/scan/count.ts` holds the pure list logic.
- The draft is saved after every change at `local('scan-draft:'+staffId)`: one draft per staff member, one bin per count.
- Each line's movement id is created when the line is added.
- **Offline limit:** the app holds catalogue data only while it is open. A draft reopened with no signal shows, but new scans can't be matched until the signal returns. For the draft to show, the Scan page joins Sites and Settings in the list of pages the app still opens when it is offline with no data (`src/workspace.tsx`).

### 5.2 `POST /api/staff/movements/batch`

- **Designed with two line types.** Release 2 builds count lines only. Movement lines (`{id, kind, item, location, destination?, employee?, request?, order?, asset?, quantity, details}`) arrive in Release 3. At that point the single-movement logic moves into a shared `applyMovement(tx, staff, line)`, and `POST /api/staff/movements` keeps working unchanged.
- **Count body:** `{id, kind:'count', location, startedAt, lines:[{id, item, counted, expected}]}`. `expected` is the available stock at the start of the count.
- **Server rules:**
  1. `need(inventory)`. The `location` must be a record of kind `location` (any type). A site is refused with 400.
  2. `claim(id)`. A replayed list returns 200 `{replayed:true}` and writes nothing.
  3. One transaction. Lock each line's item record with `row(tx, item, 'item', true)` (`FOR UPDATE`), in ascending item-id order so two lists can't deadlock. This is the same lock `POST /api/staff/movements` takes, so a count and a single movement on the same item run one after the other.
  4. For each line, compare the current available stock with `expected`. If any line differs, return 409 `{conflicts:[{line, item, expected, now}]}` and roll everything back.
  5. Otherwise, for each non-zero difference, write an `increase` or `decrease` movement and update the balance with `updateBalance`.
     - The reason is `Opening count` if no movement has ever touched that item in that bin (as `location` or `destination`). Otherwise it is `Stock count`.
     - Each movement's details are `{reason, list, before, counted}`: the available figure before the count and the counted figure. History needs these to show "Counted in A-03: 10 → 11", because a movement otherwise holds only a kind and a quantity.
  6. Serialized items: 400.
  7. Write one `count.post` audit entry.

### 5.3 Release 2 test points

| # | Seam | Proves | Where |
|---|---|---|---|
| 11 | count list logic | totals; typed quantities override; not-scanned items must be confirmed or counted; inspection excluded; another bin means finish first; differences against the starting figure | unit |
| 12 | batch endpoint, count lines | increases and decreases; the Opening or Stock count reason; each movement's details hold `before` and `counted`; a stock change during the count is refused with **nothing** posted (start a count, post an issue through the API, post the count, expect 409); posting twice changes nothing; 403 without inventory; one `count.post` entry | API, PGlite |
| 13 | count journey | scan the bin, scan items, review, confirm zeros, post, and Catalogue shows the new stock. Includes resuming after a reload, and one staff member's draft staying hidden from another's. | browser |

## 6. Releases 3–5 (designed later)

Each release gets its own short design and sign-off. All of them reuse the scanner, the labels and the batch endpoint.

- **Receive** (designed: `docs/superpowers/specs/2026-12-23-receive-design.md`):
  - bin context and an optional purchase order, with lines showing ordered, received and this delivery;
  - off-order items and over-receipt are refused;
  - purchasing-only staff must pick an order;
  - the reason defaults to "Delivery received" or the order number.
- **Issue at handover:**
  - an approved request (by name or R-number) or a direct issue;
  - lines show progress;
  - the wrong size and items off the request are refused;
  - each item comes from the bin with the most of it, unless a bin is scanned;
  - one terms acceptance and one typed name per handover;
  - a partial handover leaves the request "Partly issued".
- **Move and Returns:** described then.

## 7. Rollout

1. **Release 0.**
   1. PR into `main` (merging does not deploy).
   2. The owner applies migration `202612220001` to production. **Apply it before deploying**: the new code writes `audit.details` and reads `staff.name`, so deploying first makes every save and the Movements list fail. Apply at a quiet time; the index builds briefly block writes.
   3. The owner deploys with `npm run deploy`.
   4. Add staff names in Settings → Accounts. Superadmin accounts (including your own) cannot be changed there, by design, so set their names in the same SQL session as the migration: `update inventory.staff set name = 'Your Name' where email = 'you@…';`. Until a superadmin has a name, the Activity page shows their email and History shows "by a staff member".
   5. Check one item edit in Activity.
2. **Release 1.**
   1. PR, merge, deploy. The CSP change ships with it. **Deploy only after Release 0 is live**, with its migration applied first. Release 1 itself needs no migration, but it is built on Release 0's code.
   2. Give every location a code.
   3. Print the bin labels on Avery 5163 at 100%.
   4. Run the device check, recorded in `docs/production-readiness.md`:
      - one iPhone, in Safari and as a home-screen app, and one Android phone;
      - each reads an Avery label (both codes), a product tag and a SUPVAN print;
      - each keeps scanning when the signal drops with the app left open.
   5. Set `MIN_MODULE_MM` from the test print.
   6. On the live site, check that the scanner's `.wasm` file is served as `application/wasm` and that the scanner starts on a phone.
3. **Release 2.**
   1. PR, merge, deploy. No migration.
   2. **Before the stock-take, move every counting phone onto Release 2.** A phone that has the app open, or installed on its home screen, keeps running Release 1 until the app is fully closed. The switch to the new offline cache (v5) also drops the stored scanner engine, which is stored again only when Scan opens with signal. So on each phone, with signal:
      - open the app, close it fully (swipe it away), then reopen it;
      - open Scan, tap Count and start a count on any bin, then go back and discard it;
      - turn the signal off and check that Scan → Count still opens and the camera starts.
   3. Time one post of a full shelf: it should take a few seconds at most. Each changed line is a few database round trips, which is fine for a bin. If a shelf takes much longer, count it in parts.
   4. The opening stock-take, bin by bin.
   5. Spot-check a few bins.
   6. Known limits of Count, to tell the counters:
      - count on one phone, in one window at a time;
      - if stock moves in and out of a bin during its count and nets to zero (2 received, then 2 issued), the post is not refused, so don't count a bin while others are working it;
      - an archived location's old label can still start a count, the same as single movements; take old labels down.

## 8. Testing approach

- **TDD rules.** Tests sit only at the seams above and test behaviour through public functions and endpoints. Work in vertical slices: one failing test, then the least code to pass it, then `npm test` and `tsc`, then commit only the files involved. Refactoring happens in review.
- **Fakes** are used only at system boundaries: the camera (Chrome's fake video), the clock, and the existing sign-in and Turnstile stubs. Barcode reading always uses the real engine.
- **API tests** run on PGlite loaded with `supabase/initial-setup.sql`, so §3.1's statements go into that file before its `commit;`. Its final summary `select` must stay last.
- **Browser tests don't run `src/worker.ts`.** They run `scripts/demo-server.mjs`, a separate in-memory copy of the API. Every new route, and every new field in a response, must be added there too, in the same release.
- **Checked by hand:**
  - real phones with real labels;
  - Android's built-in reader;
  - two simultaneous saves claiming the same code, on the real database;
  - print quality on Avery sheets and SUPVAN tape.

## 9. Not in this work

- Handheld or USB scanners. The Type a code box would accept one later.
- Printing straight to a label printer.
- Asset-tracked items in counts.
- Counting stock held at client sites. It is counted with the existing movement form.
- A location hierarchy (parents for rooms, shelves and bins).
- Offline posting.
- Logging views and look-ups. Viewing personal data stays unaudited, as the readiness doc notes.
- Sign-ins. Supabase keeps its own log.
- Changes made outside the app.
- The detailed design of Releases 3–5.

## 10. Execution

- **Planning and decisions stay with the main session.** The implementation plan (`docs/superpowers/plans/`, gitignored) and every design decision are kept there.
- **Each task runs as a subagent on a cheaper model:** Sonnet for code, Haiku for mechanical edits. Each one works test-first from the plan.
- **Every task is reviewed against its tests before it's committed.** Verification claims (tests passing, builds) are always rerun by the main session, never taken from a subagent's report.

## 11. Open items

- **SUPVAN LP5120M:** confirm that its barcode menu offers Code 128 (or QR). EAN and UPC can't hold `A-03`.
- **Automatic retention is off.** Activity says "Can be removed from" rather than "deleted on".
- **iPhone behaviour:** torch control and live video in the home-screen app are confirmed only by the device check.
- **Label fonts:** closed on 22 Dec 2026. Static TTF instances exist in both official repositories (§4.5).
