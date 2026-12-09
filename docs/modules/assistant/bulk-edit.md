# Seller assistant: bulk edit in plain language (build phase 2, PR 9)

Source: the seller assistant design v5, section 6 (flow 2) and section 15 (phase 2, PR 7 of the
design's numbering), and owner decision Q6 (bring the percentage bulk edit of price and stock
forward). Core rule, unchanged: "the assistant fills, the seller saves". The model names a search
and a closed instruction; the server selects the Offers, reads their values and computes every
number; nothing is saved here. The Offers list stages the set as unsaved suggestions (next PR) and
the seller's own Save runs the normal pricing and inventory routes.

## The tool `propose_offer_changes` (DRAFT, ADR-0019 R4)

Offered to the model only when the Market's seller assistant settings and the seller's plan both
have the `bulk-edit` feature. Input, closed (any other key refuses the call):

| Key             | What                                                                                   |
| --------------- | -------------------------------------------------------------------------------------- |
| `text`          | Optional. The Offers list search (contained text of SKU, product code or name, 100).  |
| `status`        | Optional. `draft`, `pending-first-publish`, `changes-needed` or `published`.           |
| `change`        | The ChangeSet engine's closed instruction (`change-sets.md`): price multiply / add / set, stock set / add. |

There is no field for an Offer id, a seller, a market price or a competitor: the selection is the
seller's own Offers list (`own-offers.list`, the caller's `CallContext` unchanged, R3), and a
market operand cannot be expressed (section 12, ACCC).

## What the server does

1. The caller must hold the right to the value (`price` or `stock`) before anything is read.
2. catalog's `selectOwnOffers` pages through the seller's own Offers list (pages of 100, newest
   first) for the search and status, up to 2,000 ids, and gives the total.
3. 0 matches: nothing prepared. More than 2,000: "narrow the search". More than 200: the tool
   answers `needs_confirmation` with the count and makes nothing. The model can never confirm:
   the reply carries `confirmBulkEdit` (search, count, the instruction as JSON) and the panel asks
   "This changes 350 offers. Continue?". Only the seller's own Continue, `POST
   assistant/own/seller-assistant/change-sets/bulk-edits` (no model, the same checks, the body
   parsed again), makes the set (Hassan, review of #1796). The body also carries the count the
   card showed: a search that selects more now is refused (`assistant.bulk-edit-offers-changed`,
   409). Each Continue counts against the user's 10-minute rate (its own counter, the Market's
   `userMessagesPer10Minutes`; 429 `request.throttled`); it is not a message and does not spend
   the plan's monthly messages.
4. pricing's and inventory's seller reads give the price in force with its series version, and
   the open stock lines with their versions.
5. Rows: a price row per size with a price in force (a size with no price yet, or a retired
   series, is skipped: a bulk edit moves only an existing price); a stock row per size with one
   open location. Stock set to 0 takes every location of the size; any other count on a size
   with several locations is skipped (it would multiply the stock).
6. The engine applies the instruction (`createChangeSet`, kind `bulk-edit`, the seller prompt
   version). The conversation is created empty first when the message is its first one, to hold
   the set. At most one set per seller message.

Cost of one call: at most 20 list pages of 100 and 20 + 20 price and stock reads of 100 for
2,000 Offers, once a message (a second call in the same message is refused).

The model reads counts only (`offers`, `suggestions`, `unchanged`, `not_allowed`, `out_of_range`,
`skipped`), never a value, a currency or the set id. The reply carries `changeSet`, a card for the
panel: the set id, the field, the search, the same counts, `allLocations` (stock set to 0 on
every location of a size: the review page asks for it apart) and the expiry.

Rules applied at save, not here: the price jump hold (R4) in pricing, the stock floor (orders in
progress and held) in inventory, the If-Match row versions.

## Not built in phase 2 (future enhancements register)

- The port `PriceListSource` (dependency `priceLists`) now also serves the bulk edit; rename it to
  an own-Offers source when it is next touched (TODO, no behaviour).

- Special price with an end date ("10% off all dairy until Sunday"): FE-20261209-seller-assistant-bulk-special-price.
- Filling drafts in the quick-entry table ("fill the missing stock with 20"): FE-20261209-seller-assistant-bulk-draft-fill.
- A category filter (the Offers list has none): FE-20261209-seller-assistant-bulk-category-filter.
- A stock count on sizes with several locations: FE-20261209-seller-assistant-bulk-several-locations.
- The server's check of the second confirmation of a large change: FE-20261209-seller-assistant-bulk-confirm-token.

Before the assistant is switched on, the seller evaluation set (ADR-0019 decision 9) must cover
this tool: market-operand refusals, injection in product names, cross-seller ids.
