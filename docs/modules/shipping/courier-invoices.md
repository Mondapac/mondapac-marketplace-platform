# Courier invoices

Owner: the shipping module (delivery cost report, phase 3). A fleet sends the platform an invoice; an admin adds its file, the platform matches every line to its own booking and shows what does not agree. It makes no payment and never touches the seller ledger.

## Permissions

`shipping.courier-invoice.view` and `shipping.courier-invoice.manage` (protected). The default Viewer role holds neither: the invoices show what the platform pays each fleet. A use case that asks for `manage` asks for `view` too.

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

## Tables

`courier_invoices` (a number once per fleet while not voided), `courier_invoice_lines` (`counts`: at most one per booking and kind, except `adjustment` and `other`), `courier_invoice_layouts`. Invoices and lines are insert-only for the application until the decisions, Confirm and Void arrive (PR 3.2). Migration: `20261225042000_shipping_courier_invoices` (with `down.sql`).
