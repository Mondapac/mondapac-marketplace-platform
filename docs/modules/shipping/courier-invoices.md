# Courier invoices

Owner: the shipping module (delivery cost report, phase 3). A fleet sends the platform an invoice; an admin adds its file, the platform matches every line to its own booking and shows what does not agree. It makes no payment and never touches the seller ledger.

## Permissions

`shipping.courier-invoice.view` and `shipping.courier-invoice.manage` (protected). `shipping.saved-filter.share` shares a saved filter. The default Viewer role holds none of them: the invoices show what the platform pays each fleet. A use case that asks for `manage` asks for `view` too.

## The file

- CSV or XLSX, told apart by content, never by name. PDF, macro workbooks and formulas are refused. Limits: 5 MiB, 25 MiB unpacked, 5,000 rows, 64 columns, 2,000 characters a cell. XLSX is read by the shared isolated reader (`platform/xlsx-import`), one at a time (`file.busy`), first sheet only.
- The file is not stored. Columns nobody mapped are dropped while it is read. No log line, audit row or refusal holds anything from it.
- No fleet's format is known to the code: an admin says which column holds what. The mapping is remembered per Market, fleet and header row (`courier_invoice_layouts`, by the SHA-256 of the column names), with the fleet's words for each kind of charge.
- `POST /shipping/admin/courier-invoices/file-columns` answers the column names with a masked look at each. Only an amount is shown as it is; for a code only the letters before it (`del_…`). A first row that holds an amount, a date or an e-mail address is data, not names: `shipping.courier-invoice-header-missing`. A column with more than 20 different words, a word over 40 characters, an e-mail address or a long number is not a kind column.

## Rules of a line

- The amount is required, with the fleet's reference or the order reference. Kinds: `delivery`, `waiting`, `return`, `cancel`, `adjustment`, `other`. No kind column: every line is `delivery`.
- Amounts are exact minor units with GST. When GST is on top of the file's amounts, its own GST column must be mapped and the platform adds it. See "GST" below.
- A negative amount is always an `adjustment`.
- Dates need the admin's choice of day/month order; it is never guessed.
- A last row without a reference that equals the sum of the others is the file's total: left out and reported, as empty rows are. Any row that cannot be read refuses the whole file with its row number and a code.

## GST

The file is not kept, so what it says about GST is kept with the lines at upload (tax section, PR 0.7). The platform never works a GST out: not from the amount, not from a rate.

| The admin says (`mapping`)                                               | `gst_minor` of a line                                                  |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Amounts include GST (`amountsIncludeGst: true`)                          | the file's GST column when one is mapped; else, and for a blank cell, null |
| GST in its own column, on top (`amountsIncludeGst: false`)               | that column, required in every row                                     |
| No GST on this invoice (`noGst: true`, `amountsIncludeGst: false`)       | 0; a GST column is refused                                             |

- `gst_minor` null always means "not known", on older invoices too: nothing was filled in for them. 0 means the courier charged none.
- A GST goes the same way as its amount and is less than an amount that includes it; else the row is refused (`gst-invalid`).
- `POST .../:id/gst` takes the GST total of the paper invoice: `version`, `gstMinor` (a string of minor units, `-` in front for a credit note) and a `reason` (up to 500 characters, kept on the invoice only). Only for an invoice with a line whose GST is unknown (else `shipping.courier-invoice-gst-known`, 409), open or confirmed, not voided. It is the GST the other lines state, or that plus less than what the unknown lines bill (credits count below zero), so it is never below a GST the file states. The invoice total does not bound it: a credit may hold no GST. It can be corrected the same way. The lines stay unknown and nothing is split over them.
- A confirmed invoice needs a two-step code for this invoice at this version (`shipping.courier-invoice.enter-gst`, subject `<invoice id>:<version>`); an open one needs none, because Confirm asks for one.
- "No GST" is never remembered in the panel: it is asked again for every file, because the zeros it stores can only be undone by Void. The audit row of the upload says it (`noGst`).
- Confirm does not wait for the GST: an unknown GST changes no cost.
- Audit: `shipping.courier-invoice.gst-entered` with the figure before and after (minor units of the invoice's currency), the versions, the status and the session and time of the code; never the reason.
- `GET .../:id` answers `gst`: `none`, `knownMinor` (the sum of the lines that state it), `unknownCount`, `fromMinor` and `toMinor` (the range of a GST to enter) and `entered` (or null). When `entered` is there it is the GST of the whole invoice and stands instead of `knownMinor`, never on top of it.

For the tax statistics (tax section, PR 2.2): `ShippingReportingFacade.courierInvoices` answers `billed`: the whole invoice and its GST (`entered`, else the sum of the lines, null while a line does not state one; both 0 once voided). A GST entered or corrected after Confirm sends no event; it stamps `updated_at`, so `courierInvoicesChanged` names the invoice.

## The check of a line

`POST /shipping/admin/courier-invoices` sends the file again with its mapping, the number, the day and the total of the invoice. The answer is the id and the counts; the invoice is `open`. A repeated number of the same fleet is `shipping.courier-invoice-number-taken` (free again once that invoice is voided).

- The fleet's own reference finds the booking first, then the order reference: an order or part reference (`MP-XXXX-XXXX`, `-1`) or the seller order id. Only bookings of this fleet count. An order reference that may mean two deliveries of the fleet means none.
- `not-found`: no such delivery of this fleet. `already-billed`: the same kind of charge for the same booking stands on an earlier line or on another invoice that is not voided (a disputed, closed or already billed line does not hold it). `extra-charge`: any kind but `delivery`, and any charge for a booking an admin replaced or that was cancelled. `matched`: the delivery price equals the estimate exactly. `price-different`: it does not, or there is no estimate.
- The estimate is the price the fleet gave when it took the delivery over (`delivery_fallbacks`), else the quote frozen at checkout, when that quote is this fleet's. It is never another fleet's price. Unknown is null and counted (`unknown_estimate_count`), never zero.
- Every line but the matched ones waits for a decision (`undecided_count`).
- Quotes and order references come from ordering (`OrderingCourierInvoiceFacade`, guarded by `shipping.courier-invoice.view`), read before the write unit. If ordering cannot answer, nothing is stored (`shipping.unavailable`). `CourierInvoiceOrdersModule` binds it, because ordering imports shipping.
- The write unit holds an advisory lock per Market, tenant and fleet (`shipping.lock-courier-invoices`), so two invoices never both take one charge. A second invoice of the same fleet waits only as long as the role's `lock_timeout`; after that it is refused and the admin sends it again. Decisions, Confirm and Void take the same lock.
- Audit: `shipping.courier-invoice.added` with the fleet and counts only.

## Decisions, Confirm and Void

All need `shipping.courier-invoice.manage`, CSRF, and an admin who acts as themselves; answers are `no-store` and hold `id`, `status`, `undecidedCount` and `version`.

`POST /shipping/admin/courier-invoices/:id/lines/decisions` takes one `action` for up to 200 `ids`, or for every line of a `filter` (`view` required, `q`, `kind`, `decision`, as the list reads them). Never both, never neither, and an unknown filter key is refused: a missing choice must not mean every line.

| Action              | On                                        | Does                                                                                                                                         |
| ------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `accept`            | price different, extra charge             | the charge counts from Confirm on                                                                                                            |
| `dispute`           | any problem line                          | the estimate stays; the line stays open after Confirm                                                                                        |
| `set-kind` + `kind` | already billed                            | another kind of charge (not `delivery`); the line becomes an extra charge that still needs a decision. `fileKind` keeps the kind of the file |
| `undo`              | a decided line, or one whose kind was set | one step back: first the decision, then the kind                                                                                             |
| `accept`, `close`   | a disputed line of a confirmed invoice    | accepted: it counts from now on; closed: settled without paying                                                                              |

- A line the action does not fit is left alone and counted in `skipped` by reason: `matched`, `already-decided`, `not-decided`, `not-acceptable` (not found and already billed can only be disputed), `not-already-billed`, `charge-taken`. A bulk choice never overwrites a decision.
- `charge-taken`: a dispute gives its charge up, so another line may hold it when the dispute is undone or accepted later.
- Decisions ask for no two-step code; they are audited with counts and at most 50 line ids.

`POST .../:id/confirm` takes the `version` the admin saw and a fresh two-step code (`shipping.courier-invoice.confirm`). It refuses while a line is undecided (`-undecided`, with the count), when the lines do not sum to the typed total (`-total-mismatch`: void it and add it again), and when another confirmed invoice counts one of its charges (`-charge-taken`, with the first 20 rows). Then `counts` is set on the matched and accepted lines.

`POST .../:id/void` takes the `version` and a `reason` (up to 500 characters, kept on the invoice only). A confirmed invoice asks for a two-step code (`shipping.courier-invoice.void`); an open one does not. Every row stays, `counts` is cleared, and the number and the charges are free again. A void cannot be undone.

- A code is spent last, in the unit of the change, so a refusal costs none.
- Codes, all prefixed `shipping.courier-invoice`: `-not-found`, `-line-not-found` (404); `-confirmed`, `-not-confirmed`, `-voided`, `-conflict` (the version moved), `-undecided`, `-total-mismatch`, `-charge-taken`, `-gst-known` (409).
- Audit: `shipping.courier-invoice.lines-decided`, `.confirmed`, `.voided`, `.gst-entered`; ids and counts, never a line's content or the reason.
- Events, each `{ invoiceId }` only: `shipping.courier-invoice-confirmed.v1`, `shipping.courier-invoice-voided.v1` (only when it had been confirmed) and `shipping.courier-invoice-dispute-settled.v1` (a dispute accepted or closed after Confirm). Reporting takes all three (PR 3.3) and then reads `ShippingReportingFacade` (rule `system`): `courierInvoices` (fleet, day and the disputed charges of no known delivery), `courierInvoiceDeliveries` (the seller orders on it), `courierInvoicesChanged` (for the nightly reconcile) and `deliveryReportCosts`, whose `invoiced` and `fees` say what the counted lines cost a delivery (`domain/courier-invoice-cost.ts`). None of them carries a number, a reference or a line. An invoice that was never confirmed is not answered.

Later: reopening a closed dispute (FE-20261224-courier-invoice-reopen-dispute). From the review of the panel pages, done in PR 2.4 of the delivery cost report: a file column without a name reads "Column 6 (no heading)" (FE-20261224-courier-invoice-unnamed-column), and the check page says when its figures could not be read again, with Try again (FE-20261224-courier-invoice-header-refresh-error).

## The lists

All behind `shipping.courier-invoice.view`, super lists with the shared query (`sort`, `direction`, `page`, `pageSize`, `paging`), saved filters (`admin.shipping.courier-invoices`, `admin.shipping.courier-invoice-lines`; shared with `shipping.saved-filter.share`) and a CSV or XLSX export of the chosen ids or the filter.

- `GET /shipping/admin/courier-invoices` (and `/export`): the Invoices tab. Tabs `all`, `not-finished`, `confirmed`, `voided`; search by number or courier name; filters courier, invoice day, difference (`over`, `under`, `none`).
  The answer also holds the Market's `currency` and `fleets`: the couriers an invoice can be added for (the registered gateways; the test fleet only where it is on). A saved filter may hold the invoice day as a preset (`issued`), read as whole days when the filter is opened.
- `GET /shipping/admin/courier-invoices/:id`: the header of the check page. `fileTotalMinor` equals `totalMinor` when the total matches the file. `notOnInvoiceCount` counts the live bookings of the fleet made in the invoice's days (whole days of the Market) that no invoice bills; a booking another invoice bills is not missing. Null without days and on a voided invoice. `disputedCount` counts the disputes still open.
- `GET /shipping/admin/courier-invoices/:id/lines` (and `/export`): tabs `problems` (default: everything but matched, decided or not), one per result, and `all`; search by any reference; filters kind and decision (`none`, `accepted`, `disputed`, `closed`).
- An unknown estimate is null in the API, empty in a file, and last in a sort. A difference with it is empty too.
- Every XLSX cell is text. In a CSV a cell that starts with `=`, `+`, `-` or `@` gets a leading `'`, a negative amount too, as in the platform's other exports.
- `notOnInvoiceCount` has no index of its own while `carrier_bookings` is small (register: `FE-20261224-courier-invoice-unbilled-index`).

## The admin panel

`apps/admin/src/sales/delivery-costs/invoices/`, under Fulfilment, Deliveries. The tab and the check page need `shipping.courier-invoice.view`; Add, the decisions, Confirm, Void and the GST total need `manage`.

- `/delivery-costs?tab=invoices`: the list. The state of an open invoice is worked out in the panel: "Total does not match" before "n to decide" before "Ready to confirm".
- `/delivery-costs/invoices/new`: the details and the file, then the columns. The file stays in the browser between the steps and is sent again. A total written as a number is turned into minor units without rounding; more decimals than the currency has are refused. Rows the platform left out are named before the check page opens.
- `/delivery-costs/invoices/:id`: the figures, then the lines. Confirm is off while a line waits or the total does not match, and says which. Confirm and Void send the `version` on show; a refusal that says the invoice moved on reads the page again.
- A bulk action sends the ticked ids, or the list's own filter for "Select all matching" (asked first). What the API left alone (`skipped`) is shown by reason. Accept and Close after Confirm are asked first too, because they cannot be undone.
- An estimate that is not known reads "Not known", never zero, and so does its difference. "None" is a line that has no estimate by nature (an extra charge, a delivery not found or billed already).
- GST: the columns step asks one of three (in the amounts, in its own column on top, none) and says when the GST will stay unknown. The check page shows the GST of the invoice, "Not known" with "Enter GST", or the total from the paper with its reason and "Change GST". A line without a GST reads "Not known".
- "Open order" looks the order up by its reference (`ordering.order.view`).

Later: the deliveries no invoice bills as a list (FE-20261224-courier-invoice-unbilled-list) and the order id on a line (FE-20261224-courier-invoice-line-order-id).

## Tables

`courier_invoices` (a number once per fleet while not voided), `courier_invoice_lines` (`counts`: at most one per booking and kind, except `adjustment` and `other`), `courier_invoice_layouts`. An amount, a number and the booking of a line never change after the insert, and nothing is deleted. The result of a line changes only between already billed and extra charge, with `set-kind` and its undo: the application may update only the state columns of an invoice and the decision columns of a line (`kind` and `result` for `set-kind`). CHECKs hold the rules again: a confirmed invoice has no undecided line and its typed total, only a matched or accepted line with a booking counts. Migrations: `20261225042000_shipping_courier_invoices`, `20261225070000_shipping_courier_invoice_decisions`, `20261225185960_shipping_courier_invoice_gst` and `20261225185970_shipping_courier_invoice_gst_validate` (each with `down.sql`). The GST of an invoice from the paper (`gst_entered_*`) can be updated; `no_gst` and the GST of a line cannot.
