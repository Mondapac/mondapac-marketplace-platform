# Seller assistant: reading a picture or PDF (build phase 4)

Source: the seller assistant design v5 (section 5, flow 1; section 11, row `read_price_list`; Q2:
text, CSV and XLSX first, picture and PDF in phase 4), ADR-0059 and the build brief. The assistant
ships off: nothing here switches AI on.

## The two steps

1. `POST /assistant/own/seller-assistant/price-files` (seller session, CSRF,
   `assistant.seller-assistant.use`). Closed JSON body `{ data }`: the base64 of a PNG, JPEG or WebP
   picture, or a PDF of at most 10 pages, at most 5 MiB (the same 7,200 kb body parser as the price
   list route, `isSellerPriceListRequest`). The answer is the table the model copied, for the seller
   to check: `{ header, hasHeader, rows: [{ line, cells }], mediaType, pages, maxRows }`. Nothing is
   matched, suggested or saved; the file and the table are not stored.
2. The panel shows the table as plain text fields (edit a cell, remove a row), then sends the checked
   table as a pasted Tab table to `POST …/price-lists` (`source: text`). From there it is the
   phase 1 reader: the same limits, matching by barcode, SKU and name, suggestions and the seller's
   confirmation. So a misread price cannot reach a suggestion without the seller having seen it.

## What it checks, in order

A seller user's session; no Login-as-Seller (the use-case gate); the body (base64, at most 5 MiB);
the Market's Seller assistant switch; the seller's plan (`assistant.seller`) with **both** the
`price-list` and the `photo-pdf` feature (the Market's default features leave `photo-pdf` out: an
admin turns it on); the file allowance (own counter `price-list-file:<seller>`, the Market's
`sellerFilesPerHour`, a sixth per 10 minutes). Then the file's own checks, from its bytes
(`domain/seller-file.ts`): the type from the magic bytes (never a name or a declared type), size,
a picture's pixel sides (at most 8,000), a PDF's page count (at most 10; a PDF with packed objects, a cross-reference stream or a `#xx`-escaped name is refused as unreadable because its pages cannot be counted from the bytes; a page tree whose `/Count`
is higher is refused too), and a PDF with a password or with script, launch, embedded file,
rich media, XFA, submit or import actions is refused. Links and an open action are ordinary and
only data. Then the gateway: the capability's switch, the seller's own AI switch (SEL-25), no
acting-as, a model for the `vision` task type that has a recorded evaluation pass, the budget caps,
the seller's daily spend (`dailySpendCapMicroUsd` of the plan; `assistant.paused` when reached).
What the gateway settled is added to the seller's day whatever the answer was.

## The model call

Capability `assistant.seller-read-file`: task `vision`, seller-scoped, no tools, `maxInputTokens`
60,000 (a page counts 5,000), `maxOutputTokens` 6,000, 60 s, data category `seller-file`, prompt
version `seller-read-file-1` (`SELLER_READ_FILE_PROMPT_VERSION`; a change is a new evaluation). The
instructions say the file is data, to copy exactly and invent nothing, to keep only the table and
leave out contact and bank details. The answer must be one JSON object `{ header, rows }`; anything
else is `price-list.photo-unreadable`, no rows is `price-list.photo-empty`. Cells are cut to 200
characters, stripped of control and direction characters, rows are cut to the plan's rows (at most
500) and padded to the widest row.

## Errors

`file.too-large` 413, `file.unsupported-type` 415, `file.unreadable`, `file.too-many-pages`,
`file.image-too-large`, `file.password-protected`, `file.active-content` (422), plus
`price-list.photo-unreadable`, `price-list.photo-empty` (422), `assistant.paused` (503) and the
phase 1 codes.

## Not here

Counting files per month (`filesPerMonth` of the plan is not counted yet: only the hourly
allowance and the daily spend cap hold; the same gap as the price list), the evaluation set with
pictures, a PDF parser for an exact page count, shrinking a large picture before it is sent: see the
`FE-20261209-seller-assistant-photo-*` rows.
