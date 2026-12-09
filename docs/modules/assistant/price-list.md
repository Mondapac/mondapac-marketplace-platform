# Seller assistant: price list reader and matcher (build phase 1, PR 5)

Source: the seller assistant design v5, sections 5, 10 and 12, and its build brief. A seller gives a
price list; the server reads it and matches each row to a platform product. **No model is involved
in this PR and nothing is saved**: the answer is for the seller panel (PR 6) to show on the match
result page. The file and its rows are not stored.

## Route

`POST /assistant/own/seller-assistant/price-lists` (seller session, CSRF, `assistant.seller-assistant.use`;
the matching also needs the seller's own `catalog.own-product.edit`). JSON body, closed:

| Field | |
| --- | --- |
| `source` | `text` (a table pasted with Tab, or a comma table, at most 500 rows) or `file` |
| `text` / `data` | the pasted text, or the base64 of a CSV or XLSX file (at most 5 MiB) |
| `mapping` | optional column per role (0-based: barcode, sku, name, size, brand, price, stock) |
| `pricesIncludeTax` | must be `true` (see below) |

The larger body parser (7,200 kb) applies to this one route only, and only with a seller session
cookie and the CSRF header (`isSellerPriceListRequest` in `configure-app.ts`).

## What it checks, in order

A seller user's session; no Login-as-Seller (the use-case gate refuses it); `pricesIncludeTax`; the
Market's Seller assistant switch; the seller's plan (`assistant.seller`) and its `price-list`
feature; the file allowance (the Market's `sellerFilesPerHour`, on the shared 10-minute counter:
`ceil(files/6)` reads per 10 minutes). Then the table is read: a file by catalog's shared import
reader (`readTable` on the seller-assistant facade: size, unpacked size and zip-bomb guard, row,
column and cell limits, formula cells refused, found by content, never by name); a pasted
Tab table by `domain/price-list.ts`. Rows at most min(Market `maxRowsPerFile`, plan `rowsPerFile`, 2,000).

## Reading (domain/price-list.ts)

Pure code. Columns are guessed from header words (a role is given once); a table whose first row has
no known word is data, and gets the letters A, B, C as header. Columns that are not needed (cost,
supplier, vendor, e-mail, phone, ABN, contact) are never read into a row. A price is parsed in whole
minor units (a currency sign, `1,234.50` and `1.234,50` read; `18.555`, a negative, zero, a formula
or text is refused); a stock is a whole number up to a million. A row that cannot be read is skipped
with a code (`price-list.row-no-product`, `-bad-price`, `-bad-stock`, `-blank`), never guessed.

**Prices must include tax.** The platform's price basis is tax-inclusive (pricing design 4.5). A list
that says it does not is refused (`price-list.prices-must-include-tax`): converting needs each
Offer's own tax category (a GST-free item stays as it is), which is later work (FE register).

## Matching (application/price-list-flow.ts)

In the design's order, each step through the seller's own use cases with the caller's `CallContext`
unchanged (ADR-0019 R3), via catalog's seller-assistant facade:

1. **Barcode** (exact; 200 a call) through `own-product.platform-search`: only the seller's own
   categories (`SellerCategoryScope`). `found` → **matched**; already sold → **already-selling**;
   outside the seller's categories → **cant-sell** (`not-your-categories`).
2. **The seller's own SKU** (exact, any letter case) through the Offers list → **already-selling**
   with the `offerId` (at most 100 lookups a read).
3. **Name** through the same search (at most 100 a read): one product → **likely** (preselected,
   the seller confirms); two or three → **pick-one**; none → **not-on-platform**; a seller whose
   activities allow no category → **cant-sell** (`no-activity`). Rows past the limit are
   **not-checked**.

Only a barcode or SKU makes a row "matched" (design section 5): a catalog name may come from another
seller's proposal, so a name never matches by itself.

## The Offers the seller already sells (PR 6)

For a row that is **already-selling** and whose Offer is known (a SKU match; a barcode match gives
the product, not the Offer: later), the read also asks for the Offer's values now, through the
seller's own reads and the caller's `CallContext` unchanged (R3): pricing's
`PricingSellerAssistantFacade.ownRegularPrices` (use case `pricing.view-offers-prices`, permission
`pricing.price.view`) and inventory's `InventorySellerAssistantFacade.ownStock` (`inventory.view-offers-stock`,
`inventory.stock.view`). Only the regular price in force and its series version, and the stock level
and its version, cross: no held price, special or Cost. A part the seller may not read is absent and
gives no suggestion for that value. Each such row carries `current`: `state` (`ready`,
`not-found` for an Offer that is not the seller's, `several-variants`, `no-variant`), the Variant,
`priceNowMinor` and `stockNow` (the latter only when the Variant has exactly one open location).

**Change set.** When the body carries a `conversationId` (a UUID v7 the panel makes, as for a
message), the read creates that conversation as an empty holder if it is new (no message, no turn)
and makes a `price-list` change set (`createChangeSet`, 30 minutes, closed to the seller user) from
the rows that can be compared: an `offer-price` row (list price against the price in force, with the
series version) and an `offer-stock` row (list stock against the one open location, with its row
version). The list's own numbers are the suggestions; the engine only checks them (range, same
currency, unchanged rows left out, rights now). A refusal of the set never fails the read (the file
allowance is spent): it comes back as `changeSetNotice` (`nothing-to-change`,
`assistant.change-set-empty`, `assistant.change-set-limit`, ...). Without `conversationId` the read
shows the values now and makes no set. Nothing is saved to an Offer, and the audit row is the
change set's (`assistant.change-set.created`).

## The seller panel (PR 6)

Page `/offers/price-list` (permission `assistant.seller-assistant.use`; the API checks everything
again): paste or pick a CSV or XLSX file (checked at 5 MiB before it is sent), say the prices include
GST, read. The result shows the counts as chips (only statuses that occur), a search over name, SKU,
barcode and brand, 50 rows a page, the price and stock now beside the list's for the Offers already
sold, the skipped rows, the mapping guess for the seller to check, and the 30-minute suggestion set
with "Discard them" (`DELETE .../change-sets/:id`). The seller BFF allowlist has
`POST assistant/own/seller-assistant/price-lists` (body cap 7200 KiB, this route only) and
`GET`/`DELETE .../change-sets/:id`. The panel reaches the page from the assistant side panel
("Read a price list", shown when the plan has the `price-list` feature).

## Saving the suggestions (PR 7)

The result page reads the set (`GET .../change-sets/:id`) and turns each unused `offer-price` and
`offer-stock` row into a field under its line (`sourceLine`): the value now, the list's value marked
"✦ Suggested" (a seller change shows "Your edit"), and ✕ to drop it. The save bar counts
"N suggested · M your edits"; Discard discards the set on the server. "Save N changes" sends each
kept value through the same writes as the Offer page (`sendSizeWrites`: `PUT pricing/seller/offers/
:id/variants/:id/regular-price` with the step-up guard, `PUT inventory/seller/offers/:id/variants/
:id/sources/:id/stock`), with `expectedVersion` = the row's `baseVersion`. So every rule of those
writes holds, and a value changed since the list was read is refused as stale (`conflict.stale`),
never overwritten: the field goes and says so. A price saved but held for review (rule R4,
`pending-review`) shows "Saved · waits for review". Before anything is sent, the price fields of the
page shown are previewed (`POST pricing/seller/regular-price-previews`, PR 4a, at most 50 lines a
call, each amount once): "Goes live when saved", "Will be reviewed", or the refusal. No preview is no
badge; the save still decides. The seller BFF allowlist gains that POST. Rows for new draft Offers
(`draft-*`) are not staged here.

Dropped values can be brought back (Undo). When the set's 30 minutes are over the page stops
staging: the fields are read-only, the save bar goes and a banner says to read the list again; a
throttled preview waits for its `retryAfterSeconds`. After a save the banner counts what was saved.

Deliberate deviation from the design (reviewed by Mohammad, 9 Dec): the design put suggestions into
the existing Offers list or quick-entry table. For a price list they are staged on the result page,
which keeps every row's read-time version and is not limited to the Offers of one list page. What the
design requires holds: unsaved, marked ✦, saved only by the normal writes. Bulk edits (phase 2),
where the seller already is in the Offers list, may stage there.

The saves do not yet send `X-Change-Set-Id`, so the Audit source stays `manual` and the set's rows
are not marked used (deferred: `seller-assistant-change-set-save-source`, a module-cycle question
for the architect; the review recommends a port in `platform/` that assistant implements, like
`STEP_UP_CONSUMER`). Until then, reading the same set again within its 30 minutes shows suggestions
that were already saved; saving one again is refused as stale, so nothing is overwritten.

## Rows that are not Offers yet (PR 8)

A "Products you don't sell yet" card above the table (`price-list-new-offers.tsx`):

- "Sell N products" makes a draft Offer for every Matched row and each Likely row the seller ticked
  ("This is my product: …"), once per product, through the same create as "Add offer"
  (`createDraftOffer`: the seller's usual condition and handling). Refusals are listed per product;
  "too many requests" stops the loop. Then it opens the quick entry table (`/offers/new?ids=`, also for one draft, first
  20; the rest wait in Drafts). When some creates were refused it stays, lists them, and offers
  "Open the N drafts made"; a second "Sell" adds its values to the stored hand-over.
- The list's price and stock go along in `sessionStorage` (`mondapac.price-list.prefill.v1`, this
  tab only, 30 minutes, read once and removed, checked as data: UUID keys, digit strings, whole
  stock 0-1,000,000, a price only in the Market currency). The contract belongs to the quick entry
  table (`catalog/quick-entry-prefill.ts`); the assistant only writes it. The table types the values
  into a one-size draft's empty fields, marked "✦ Price list" with a banner; values for drafts that
  never open in it are only dropped after 30 minutes or the next quick entry visit; nothing is saved
  until the seller saves there through the normal writes. A draft with several sizes gets nothing.
- "Not on Mondapac" rows (john's choice, 9 Dec 2026): "Download the import file" reads the import
  template (`GET catalog/seller/imports/template`, mode `my-products`) and writes a CSV with the
  template's own headers, SKU, title (name and size), brand and barcode filled in, every other column
  (category, type, ...) left for the seller, and a link to Import. Every cell goes through the
  platform's formula guard (`@mondapac/platform-import` `csvLine`), so a cell a spreadsheet would run
  as a formula gets a leading apostrophe. The seller import does not take that apostrophe off again
  (it is not a formula cell any more, so the import accepts it): a SKU or title starting with
  `= + - @` comes back with it and the seller edits it in the file. Price and stock are not import
  columns; they are set on the Offer after the import. No new route, table or admin queue.

## Not in this PR

Choosing among the "Pick one" candidates (`-pick-one`), the list's values after an own-product
import and beyond the first 20 drafts (`-own-product-values`), an Offer found from a barcode, Offers with several
Variants or locations, and every model step. The result list is in memory (nothing is stored), so it
has chips, search and paging but not the full super list (views, saved filters, export). Deferred
items are in `docs/future-enhancements` (area assistant): `seller-assistant-price-list-apply`,
`-multi-variant`, `-barcode-offer`, `-result-super-list`, and PR 5's `-files-per-month`,
`-ex-tax-prices`, `-model-extract`, `-cost-column`, `-big-files`.

## Logs and audit

The use case logs fixed fields only (outcome code, row and skipped counts, Market, correlation id):
never a file name, a cell or a product. Reading changes nothing, so it writes no audit row; the
change set made from it is audited as in `change-sets.md`.
