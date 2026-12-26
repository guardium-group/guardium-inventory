# Release 3: Receive, design

Part of the scanning work. The parent spec is `2026-12-22-scanning-and-activity-log-design.md`; this one replaces its §6 "Receive" bullet. The storyboard is `../storyboards/2026-12-23-receive.html` (frames 3.1–3.12), signed off 23 Dec 2026.

## 1. Goal

Staff receive a delivery on their phone: pick its purchase order (or none), scan a bin, scan what goes into it, switch bins as they go, review, and post the whole delivery as one list. The order's received figures and status update in the same transaction. It's built on a posting core shared with Count, so it saves on the phone, locks while it's sent, and never posts twice.

## 2. Decisions (23 Dec 2026)

| Topic | Decision |
|---|---|
| Who receives against an order | Staff with **inventory or purchasing**. Purchasing-only staff must pick an order. Inventory staff can also receive without one. Creating and cancelling orders stays with purchasing. |
| Asset-tracked items | Refused in the list. They're received with **Record a movement**, one asset at a time, as today. |
| Bins | **Switch as you go.** Scanning a bin label sets where the next items go. One list covers the whole delivery. The same item in two bins is two lines. |
| Reference | One optional **packing slip or delivery note** field, up to 40 characters, stored on each movement and on the activity entry. Activity search matches it. |
| Supplier details | Inventory staff see suppliers, including email and phone, read-only. Receive shows them on the order tab. A supplier's free-text notes stay with purchasing staff (follow-up, 24 Dec). |
| Build | Approach A: a Receive screen on a **shared posting core** taken out of Count. Count's behaviour doesn't change in Release 3 (the 24 Dec follow-up closes one gap in it; see §5). |

## 3. Flow (frames 3.1–3.12)

**Scan page (3.1).** The job bar shows **Count** (inventory) and **Receive** (inventory or purchasing). Each list saved on the phone has its own banner with Continue and Discard: a count, a delivery, or both. A list that was sent with no answer says it "may already have posted".

**Start (3.2), at `#/scan?job=receive`.**
- One `refresh()` loads orders and stock. If it fails: "Couldn't load the open orders. Check your signal and try again." Nothing starts. If the refresh shows the picked order is now closed: "<PO> is closed now. Pick another order." Starting needs signal; carrying on doesn't.
- **The order list** shows open orders (`closed_at` null), newest first. Each reads "PO-7F3A · Northline Uniforms", then "5 lines · 6 of 54 units received · ordered 18 Dec", with a status badge (Open or Partly received).
- **Search** matches the order number shown in the app (`shortId('PO',id)`), the first 8 characters of the id (the number on order PDFs printed before this release), and the supplier name. Matching ignores case.
- **No purchase order** shows only to staff with inventory: "Inventory staff only: deliveries without an order, and extras beyond one."

**Receiving (3.3–3.6).**
- **Header:** "Receiving PO-7F3A · Northline Uniforms", or "Receiving a delivery" without an order. Under it: "started 10:02 · saved on this phone".
- **The bin bar** shows "Into Bin 3 · A-03" with Change, or "No bin yet" with Choose a bin. **Choose a bin** opens the same location sheet Count uses.
- **A bin label** (a location record) sets the current bin. If the list already has lines, the app's usual toast (at the top of the screen; the storyboard drew it at the bottom) says "Now receiving into Bin 4 · A-04". Sites have no labels, so a site can't be scanned; the server still refuses one (§4).
- **An item scan** adds 1 to the (item, current bin) line, creating it if needed, and flashes it. Tap the figure to type a quantity from 1 to 1,000,000. 0 removes the line. Empty cancels.
- **Refused with a problem sound, nothing added:**
  - an item before any bin: "Scan a bin label first, so the app knows where <item> goes.";
  - an item not on the order: "<item> isn't on PO-7F3A.";
  - more than is still to come, scanned or typed: "That's all <n> <item> still to come on PO-7F3A." When nothing of the item is left to come: "Nothing more of <item> is still to come on PO-7F3A." For typing, the editor keeps its old figure;
  - an asset-tracked item: "<name> is tracked as individual assets. Receive it with Record a movement, one at a time.";
  - an asset tag: the same message, naming the asset's item.
- **Unknown codes** work as in Count:
  - offline: "That code isn't in the data on this phone. Link it to an item when you're back online.";
  - online: refresh once, then resolve again;
  - still unknown, with inventory: the link sheet, and the linked item is then added;
  - still unknown, without inventory: "Ask inventory staff to link this barcode."
- **Two tabs** when there's an order:
  - **This delivery:** lines grouped by bin, in the order the bins were first used, with "<n> units" per bin.
  - **Order · <k> of <n> lines to come:** Item / Ordered / Before / Now / To come, plus a supplier line "Name · phone · email" (any part that's empty is left out). Without an order there are no tabs.
- **Footer:** "<b> bins · <u> units" and Review, which is disabled with no lines.

**Review (3.7).**
- Lines are grouped by bin: Item / Received.
- With an order, a summary: "This delivery: <u> units on <k> of <n> lines. After posting, <m> lines still to come: <label> (<qty>), …". It says "After posting, the order is complete." when nothing is left.
- An optional field, "Packing slip or delivery note", up to 40 characters. It's saved with the list as it's typed.
- **Post delivery:**
  - disabled offline, while posting, with no lines, or while any line is over;
  - the offline note: "You're offline. Your delivery is saved on this phone. Post it when you're back online. Nothing posts by itself."

**The order changed meanwhile (3.8).** These are 409 answers; nothing is posted and the list unlocks.
- **`over_receipt`:** the phone replaces each order line's `before` with the server's received figures and marks every line of an item that no longer fits. The banner reads "Someone received part of <PO> while you were working. Nothing was posted. <item>: <received> of <ordered> now received, so only <room> more fit. Change the marked lines, then post again." With several items: "<n> items no longer fit. Change the marked lines, then post again." A marked line shows "Only <room> more fit". Changing the quantity clears the mark once the item fits.
- **`order_closed`:** "<PO> was closed while you were working. Nothing was posted. If this delivery was already received, discard this list."
  - Inventory staff get **Discard** first, then **Receive without the order**. The usual reason an order closes mid-delivery is that someone else received it, so discarding is the safe default. Receive without the order drops the order and keeps the lines and bins; the reason becomes "Delivery received". (Follow-up, 24 Dec: Discard was added for inventory staff.)
  - Purchasing-only staff get Discard only.

**Posted (3.9).**
- Heading "Delivery received". "Received <u> units into <b> bins." With an order it adds "<PO> is now partly received: <m> lines still to come." or "<PO> is now fully received.", or, on a retry answered after the order was cancelled, "<PO> has since been cancelled." The totals and the status come from the server's answer.
- One line per posted line: "<item> → <bin code or name>  +<qty>".
- "Reason <PO or Delivery received>[ · <reference>]. Recorded in Movements." Staff who can't open Movements (purchasing only) see "Recorded on <PO>." instead.
- **Receive another delivery** and **Done**. The data refreshes in the background.

**No answer (3.10).** This is the shared locked view.
- It shows "Receiving <PO or a delivery>", then "sent <time> · locked on this phone until it posts".
- **Posting the delivery…** while sending; the no-answer message ("…this delivery may or may not have posted…") otherwise.
- Read-only lines are grouped by bin, with Try again and Discard. Discard asks: "This delivery may already have posted. Discarding removes it from this phone only."

**History (3.11).** A movement whose `details.list` is set and whose kind is `receive` reads:
- in an item's History: "Received <qty> into <bin code or name>" + " · <reason>" + " · <reference>";
- in a location's History: "Received <qty> <item label>" + " · <reason>" + " · <reference>".

Other receipts keep "Received <qty>".

**Activity (3.12).**
- **The entry:** action `receive.post`, label "Received stock", record = the order (or none), summary "<u> units · <b> bins[ · <reference>]".
- **The filter:** it's under the Stock type.
- **Search** also matches `details->>'reference'`.
- **A record's "View all"** also matches `details->'lines'` containing that location.

**Copy.** Counts use the singular when the number is 1: "1 bin", "1 unit", "1 line". Order numbers are always `shortId('PO',id)`, for example "PO-7F3A".

## 4. Server: `POST /api/staff/movements/batch` with `kind:'receive'`

The route now takes `kind:'count'` (unchanged) or `kind:'receive'`. Permission: anyone without inventory or purchasing gets 403 before the body is read. Then, by kind: count needs inventory, as now.

**Body.** All uuids are lower-cased at parse, as Count's are.
```
{ id: uuid, kind: 'receive', order?: uuid, reference?: string (trimmed, 1–40; empty is dropped),
  lines: [{ id: uuid, item: uuid, location: uuid, quantity: int 1–1,000,000 }] (1–500) }
```

**Steps, in one transaction:**
1. **No order and no inventory permission:** 403 "Receiving without a purchase order needs the inventory permission".
2. **A duplicate line id, or the same (item, location) twice:** 400 "Each item can appear once per bin".
3. **`claim(tx,id,s,'receive')`.** On a replay, return `{replayed:true, posted, order}`:
   - `posted` is rebuilt from the movements where `details->>'list'=id`, in the audit entry's line order;
   - `order` is `{id,status,received}` read from the order now, if there is one.
4. **Locations:** each distinct one must be a `location` record. A site gives 400 "Deliveries to a site are recorded with the movement form"; anything else gives 404.
5. **Items:** locked with `row(tx,item,'item',true)` in sorted id order. A serialized item gives 400 "<name> is tracked as individual assets, so it can't be received here".
6. **The order**, locked after the items, in the same order the single-movement route uses (item, then order):
   - missing: 404;
   - `closed_at` set: 409 "<PO> is closed. Nothing was posted." with `{code:'order_closed'}`;
   - an item not on its lines: 400 "<name> isn't on <PO>";
   - for each item, `received[item] + this delivery > sum of the ordered quantities` gives 409 "More than is still to come on <PO>. Nothing was posted." with `{code:'over_receipt', received:<the order's received map>}`;
   - otherwise write `received`, `status` and `closed_at`. `status` is 'received' when **every distinct item** has received at least the sum of its ordered quantities, else 'partial' (see "Orders that list an item twice" below).
7. **Movements:** for each line, sorted by item then location, `updateBalance(+quantity available)`, then insert a `receive` movement. Its `details` are `{reason, reference?, list:id, order?}`. The reason is `PO-XXXX` (the order's short number) or "Delivery received".
8. **One audit entry:** `receive.post`, record = order or null. Details: `{list, order?, reference?, units, bins, lines:[{item, location, quantity}]}`.
9. **Answer:** `{ok:true, posted:[{id,item,location,quantity}], order?:{id,status,received}}`. `received` is the order's map after this post, so Posted's "lines still to come" is right even if someone received other lines meanwhile. A replay returns the same shape, read from the order now.

**Orders that list an item twice.** Nothing stops an order from having the same item on two lines. Today's single route marks such an order complete when either line is met, then refuses the rest as closed. This release fixes it in the single route, the batch route and the demo server: completeness and "to come" are worked out **per item**, against the sum of that item's ordered quantities. The order tab shows one row per item. This changes how some existing orders close: an order with a repeated item now stays partly received until the total arrives.

**Case of ids.** Order lines and `received` keys are stored as sent. Both routes compare item ids lower-cased, and write `received` keys lower-cased.

**Other server changes:**
- **Records visibility:** inventory staff also get `order` and `supplier` records, read-only.
- **The single-movement route:** a receipt against an order needs purchasing **or inventory**.
- **Activity:** add `receive.post` to the Stock type. Search adds `details->>'reference'`, and the record filter adds the lines-location match.
- **The demo server mirrors all of it.**

**Locking.** Receive locks items in sorted order, then the order. Count locks items in sorted order. The single route locks one item, then the order. None of them takes an order lock before an item lock, so they can't deadlock.

**No migration.** It uses the existing tables, and `commands.action` and `movements.kind` have no check constraints.

## 5. Shared posting core

- **`src/lib/scan/list-store.ts`.** One serial queue for every read, save and removal.
  - `listKey.count(staff)` = `scan-draft:<staff>`, unchanged, so counts in progress survive the deploy.
  - `listKey.receive(staff)` = `receive-draft:<staff>`.
  - `readList` returns `{ok:true,value}` or `{ok:false}`. `saveList` resolves to true or false. There's also `discardList`, and `savedAt`, moved from Count.
- **`src/lib/scan/post-list.ts`.** `postList({draft, save, onLocked, send, discard, now})` does:
  1. lock (`pending:true`, `sentAt`);
  2. await the save;
  3. `onLocked`;
  4. send.

  It returns `posted` (after `discard` resolves), `refused` (an `ApiError` with status below 500), or `no-answer` (anything else). `clearPending` removes `pending` and `sentAt`.
- **`src/components/scan-list.tsx`.**
  - `LockedList`: title, sent time, posting state, the no-answer message, read-only lines passed in, Try again, and Discard with its confirmation.
  - `SaveWarning`.
  - `SavedLists`: one banner per saved list, for the Scan page.
- **Count uses all three.** Its 27 browser steps passed with no test edits in Release 3; the follow-up adds one.
- **A list being posted never changes** (follow-up, 24 Dec, both screens). Every change to the list ignores a locked draft. A code check that finishes after Post is tapped is dropped. Review stays off while a code is being checked. Count had this gap from Release 2; the follow-up closes it there too.
- **Sign-out** reads both keys and names each saved list.

## 6. Small changes elsewhere

- **The Purchase order field** in Record a movement shows for inventory staff too. It's still required for purchasing-only staff.
- **The order PDF** prints `Purchase order PO-XXXX`, the number the app shows.
- **The Purchasing page badge** reads "Partly received" for a partly received order. Today the shared status badge reads "Partly issued", which is right for requests and wrong for orders.
- **`ApiError`** gains `received?: Record<string,number>`, from the 409 body.
- **Service worker cache:** `guardium-shell-v6`, then `guardium-shell-v7` in the 24 Dec follow-up, so phones that went offline keep the fixed Count code. The walkthrough test's cache name changes to match.

## 7. Test points

1. **The posting core:** lock saved before send; `onLocked` after the save; posted only after discard; refused for 400, 403 and 409; no answer for 500, 502 and network errors. Count's journeys unchanged.
2. **Receive list logic** (pure):
   - start with and without an order;
   - set the bin;
   - add a scan: same line, new bin, no bin, off the order, over;
   - set a quantity: range, 0 removes, over refused;
   - apply an over-receipt conflict (figures update, marks set and cleared);
   - drop the order;
   - can post; grouping by bin; the summary; the batch body.
3. **API, receive batch:**
   - without an order, by inventory: stock up, reason "Delivery received", reference stored, one `receive.post`;
   - partial then full receipt: status `partial`, then `received` with `closed_at`;
   - over-receipt, including after a single-movement receipt in between: 409 `over_receipt` with `received`, nothing written;
   - an order listing an item twice stays partly received until the total arrives, through either route;
   - off the order: 400. A closed order: 409 `order_closed`;
   - purchasing-only without an order: 403; with an order: 200. Inventory-only with an order: 200;
   - 403 for staff with neither permission;
   - serialized: 400. Site: 400. Not a location: 404;
   - duplicates: 400;
   - replay, also with an upper-cased id;
   - exactly one audit entry.
4. **API, other:**
   - inventory staff read orders and suppliers;
   - the single route lets inventory receive against an order;
   - Activity search by reference; an item's and a bin's "View all" find the receipt;
5. **Wording:** the activity summary and label; History lines for item and location; order search matches the short number, the old 8 characters and the supplier.
6. **Browser journeys** (new `tests/browser-receive.mjs`):
   1. who sees Receive;
   2. start with an order and search for it;
   3. a scan before a bin is refused;
   4. bins switch with a toast;
   5. typing a carton quantity, and over refused;
   6. off the order refused, and assets refused;
   7. the order tab figures and the supplier line;
   8. Review grouped, with the summary and reference, then post;
   9. Posted, the Purchasing page figures, History, Activity searched by reference;
   10. without an order (inventory), and purchasing-only gets no such button;
   11. offline: saved, resume, Post disabled;
   12. a lost answer and a 5xx, locked through a reload, posting once;
   13. over-receipt after another receipt: mark, fix, post;
   14. order closed: receive without it;
   15. a count and a delivery saved together, and sign-out names both.
7. **Screen sizes:** the job bar, start, receiving, the order tab, review, the conflict, and posted, at 9 sizes.
8. **Regression:** all existing suites, unchanged apart from the cache name.

## 8. Rollout

1. PR, merge, deploy. No migration.
2. Each counting or receiving phone, with signal: open the app, close it fully, reopen it, and open Scan once. The v7 cache (v6 if Release 3 ships without its follow-up) stores the scanner again.
3. Receive the first real delivery against its order, then check the Purchasing page.

## 9. Known limits

- **Order numbers can repeat.** `PO-XXXX` is the last 4 characters of the order id, so two orders will share a number after a few hundred orders. The app tells them apart, because each movement stores the order id. Paper can't, now that PDFs print the short number. Search shows both matches.
- **An item listed twice on one order.** Received figures are kept per item, so on the Purchasing page each of its lines shows the item's total received, for example "4/2" and "4/3". The order still completes only when the item's total has arrived.
- **Archived bins.** An archived bin's old label still sets the bin, as in Count, so stock can be received into a closed bin. Take old labels down.

## 10. Not in this release

- Receiving asset-tracked items in a list.
- Editing an order, or receiving more than it holds. Extras go on a delivery without an order.
- Scanning a printed order.
- Damaged-on-arrival handling: leave those items unscanned, so they stay "to come".
- Two windows receiving for one staff member at once: the last save wins, as in Count.
