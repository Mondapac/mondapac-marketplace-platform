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

## Not in this PR

Change sets (PR 6 builds the rows once drafts and current values are known: the price and version of
an existing Offer's variant need pricing and inventory reads), the result page, the bulk product
request, staging into the quick-entry table, the seller BFF allowlist entry for this route, and every
model step. Deferred items are in `docs/future-enhancements` (area assistant):
`seller-assistant-price-list-files-per-month`, `-ex-tax-prices`, `-model-extract`, `-cost-column`,
`-big-files`.

## Logs and audit

The use case logs fixed fields only (outcome code, row and skipped counts, Market, correlation id):
never a file name, a cell or a product. Reading changes nothing, so it writes no audit row; the
change set made from it (PR 6) is audited as in `change-sets.md`.
