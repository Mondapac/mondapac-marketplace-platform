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
- Amounts are exact minor units with GST. When the file's amounts have no GST, its own GST column must be mapped; the platform adds it and never works it out.
- A negative amount is always an `adjustment`.
- Dates need the admin's choice of day/month order; it is never guessed.
- A last row without a reference that equals the sum of the others is the file's total: left out and reported, as empty rows are. Any row that cannot be read refuses the whole file with its row number and a code.

## The check of a line

`POST /shipping/admin/courier-invoices` sends the file again with its mapping, the number, the day and the total of the invoice. The answer is the id and the counts; the invoice is `open`. A repeated number of the same fleet is `shipping.courier-invoice-number-taken` (free again once that invoice is voided).

- The fleet's own reference finds the booking first, then the order reference: an order or part reference (`MP-XXXX-XXXX`, `-1`) or the seller order id. Only bookings of this fleet count. An order reference that may mean two deliveries of the fleet means none.
- `not-found`: no such delivery of this fleet. `already-billed`: the same kind of charge for the same booking stands on an earlier line or on another invoice that is not voided (a disputed line does not hold it). `extra-charge`: any kind but `delivery`, and any charge for a booking an admin replaced or that was cancelled. `matched`: the delivery price equals the estimate exactly. `price-different`: it does not, or there is no estimate.
- The estimate is the price the fleet gave when it took the delivery over (`delivery_fallbacks`), else the quote frozen at checkout, when that quote is this fleet's. It is never another fleet's price. Unknown is null and counted (`unknown_estimate_count`), never zero.
- Every line but the matched ones waits for a decision (`undecided_count`).
- Quotes and order references come from ordering (`OrderingCourierInvoiceFacade`, guarded by `shipping.courier-invoice.view`), read before the write unit. If ordering cannot answer, nothing is stored (`shipping.unavailable`). `CourierInvoiceOrdersModule` binds it, because ordering imports shipping.
- The write unit holds an advisory lock per Market, tenant and fleet (`shipping.lock-courier-invoices`), so two invoices never both take one charge. A second invoice of the same fleet waits only as long as the role's `lock_timeout`; after that it is refused and the admin sends it again. Confirm and Void must take the same lock (PR 3.2).
- Audit: `shipping.courier-invoice.added` with the fleet and counts only.

## The lists

All behind `shipping.courier-invoice.view`, super lists with the shared query (`sort`, `direction`, `page`, `pageSize`, `paging`), saved filters (`admin.shipping.courier-invoices`, `admin.shipping.courier-invoice-lines`; shared with `shipping.saved-filter.share`) and a CSV or XLSX export of the chosen ids or the filter.

- `GET /shipping/admin/courier-invoices` (and `/export`): the Invoices tab. Tabs `all`, `not-finished`, `confirmed`, `voided`; search by number or courier name; filters courier, invoice day, difference (`over`, `under`, `none`).
- `GET /shipping/admin/courier-invoices/:id`: the header of the check page. `fileTotalMinor` equals `totalMinor` when the total matches the file. `notOnInvoiceCount` counts the live bookings of the fleet made in the invoice's days (whole days of the Market) that no invoice bills; a booking another invoice bills is not missing. Null without days and on a voided invoice.
- `GET /shipping/admin/courier-invoices/:id/lines` (and `/export`): tabs `problems` (default: everything but matched, decided or not), one per result, and `all`; search by any reference; filters kind and decision.
- An unknown estimate is null in the API, empty in a file, and last in a sort. A difference with it is empty too.
- Every XLSX cell is text. In a CSV a cell that starts with `=`, `+`, `-` or `@` gets a leading `'`, a negative amount too, as in the platform's other exports.
- `notOnInvoiceCount` has no index of its own while `carrier_bookings` is small (register: `FE-20261224-courier-invoice-unbilled-index`).

## Tables

`courier_invoices` (a number once per fleet while not voided), `courier_invoice_lines` (`counts`: at most one per booking and kind, except `adjustment` and `other`), `courier_invoice_layouts`. Invoices and lines are insert-only for the application until the decisions, Confirm and Void arrive (PR 3.2). Migration: `20261225042000_shipping_courier_invoices` (with `down.sql`).
