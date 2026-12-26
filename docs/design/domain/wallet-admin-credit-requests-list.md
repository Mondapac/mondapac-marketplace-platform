# As built: the admin Credit requests list (list 24, 2026-11-16; Store credit page since 2026-12-26)

The Market's admin credit issues and requests (customer wallet package 2a, maker-checker) as a
super list (super list plan phase 4): views with counts, filters, sort, page numbers or
Previous/Next, row actions and an export. Read only: approving and rejecting run through their own
use cases, which check `wallet.credit.approve`, the step-up, the four-eyes rule and the expiry
again. No bulk money action exists; the only bulk action is the export. Both routes need
`wallet.credit.view`, are admin only and are refused in an acting-as session.

## List: `GET /wallet/admin/credit-requests`

- **Views:** `view` pending (default), decided (approved, rejected, expired), granted (granted at
  once, under the caps) or all. `counts` gives every view for the Market, whatever the filter, from
  one grouped statement on the status.
- **Older queue:** without `view`, a `status` of pending, decided or granted is read as the view, so
  the panel's request queue keeps sending `status`, `cursor` and `limit` and reads the same rows
  and `nextCursor` (20 rows by default).
- **Filters:** `status` (one status inside the view; a status the view does not show is refused
  as `outside-view`), `reason`,
  `approvalReason`, `q` (below), `requestedBy` (an admin
  account id, or `me`), `from`/`to` on the request time, `minAmount`/`maxAmount` (minor units, both
  ends included).
- **Search (accounting PR 0.5, 26 Dec 2026):** `q` is a request id or a customer account id, exact, or 2 to 80
  characters of a customer's name or a whole email address. Names live in `identity`, so the search asks its
  facade for the matching accounts first, outside the database unit, and the list then filters on those ids.
  Three answers of identity stay apart: not allowed (`names: 'hidden'`, a name finds nothing), not
  reachable (`access.unavailable`, 503, never the whole list) and more matches than one search looks at
  (`searchCapped: true`). The words are never stored, logged or put in the page's address, and the panel's
  server refuses a `q` it cannot pass on instead of dropping it.
- **Sort:** requested (default, newest first), amount, expires, decided; a request without an
  expiry (granted at once) or not decided yet sorts last either way; the request id breaks ties.
- **Paging:** page numbers with a total (default 25, `pageSize` 1 to 100, up to row 1,000,000) or
  Previous/Next with `cursor` and `limit`, newest first only. A total of a filter that is only a
  view (and one status) comes from the counts, without a second count.
- **Rows:** as before plus `actions`: `open`, and `approve` and `reject` on a pending request that
  another admin asked for and that has not expired, when the caller holds `wallet.credit.approve`
  (asked once per page through `wallet.credit-approve-probe`). The maker never sees them on their
  own request.
- **Names (accounting PR 0.5):** each row has `customerName`, `customerEmail`, `requestedByName` and
  `decidedByName`, read from `identity` for the rows of the page only. The customer's two need
  `identity.customer-account.view`; the page's `names` is `shown`, `hidden` or `unavailable`, and speaks of
  customers only. Missing names never fail the list: the panel shows the short id.

## Export: `GET /wallet/admin/credit-requests/export`

- `format` csv (default) or xlsx; base columns Request ID, Customer ID, Amount (decimal of the
  currency), Currency, Reason, Status (the panel's words), Requested by, Requested (UTC); optional
  `columns` note, approval-reason, expires, decided-by, decided, decision-reason, journal, in the
  order asked.
- `ids` (at most 200) writes those requests in the order given; an id that is not a request of the
  Market refuses the whole file as `wallet.credit-request-not-found`. Without `ids`, the list's
  selector and sort, at most 10,000 rows (`batch.too-large`, 413, with the total above that).
- A search by name works as in the list, but a file is never less than it says: without the right to see names it
  is `access.denied`, and with too many matches `validation.failed` (`q`, `too-broad`). The file holds ids, no names.
- CSV: a text cell that starts with `= + - @` gets a leading quote; XLSX: every cell is a string.
  The admin's note is written only when the `note` column is asked for.

## Data

No migration. The pending and granted views read through
`(market_id, status, requested_at DESC, id DESC)`; the decided and all views and the other sorts
sort the Market's requests. Every issue stays as a row (granted at once included), so when the
volume grows, add `(market_id, requested_at DESC, id DESC)` and an index for `q` on
`customer_account_id`. The cursor is in milliseconds while the column keeps microseconds; every
request time is written from the Clock in milliseconds, so it is exact. The old
repository `list` method is replaced by the list reader (`ADMIN_CREDIT_LIST_READER`).
