# Seller assistant: change sets (build phase 1, PR 4)

Source: the seller assistant design v5 (sections 3, 10 and 12) and its build brief. Core rule:
"the assistant fills, the seller saves". A change set is a short-lived list of suggested values
for the seller's own Offers (or new draft Offers from a price list). Nothing in this module ever
saves a value to an Offer: the seller panel shows the rows as unsaved suggestions, and the
seller's own Save runs the normal routes of pricing, inventory and catalog.

## The engine (`domain/change-set.ts`)

- A tool hands the engine rows it **selected** from server data. A price list row carries the value
  read from the file; a bulk edit (phase 2) carries a closed instruction applied to the row's own
  value: price `multiply` (factor "0.5" to "2", up to 4 decimals, as a string), `add`, `set`, an
  optional rounding (step 1, 5, 10, 50 or 100 minor units; nearest, up or down); stock `set` or
  `add` (stops at 0). The instruction has no field for a market operand, so "median minus 5%" is
  refused (ACCC, section 12).
- Whole-number arithmetic only (BigInt minor units). A result out of range is dropped, never
  clamped. Rows that would not change, or that need a right the caller lacks, are left out and
  counted (`unchanged`, `withheld`, `outOfRange`). A malformed row refuses the whole set.
- Rights (checked when a set is made, read and used, through the use-case gate):
  `offer-price` needs `pricing.price.edit`; `offer-stock` needs `inventory.stock.edit`; the
  `draft-*` rows also need `catalog.own-product.edit`.

## Ownership and life

- Id: 128 random bits written as a UUID. Owned by the seller, the seller user, the Market and the
  conversation; another user's set, a teammate's too, is "not found".
- 30 minutes from creation (a CHECK), never extended. Each row is used once (`used_at`, one
  UPDATE). At most the Market's `liveChangeSetsPerSeller` open sets per seller; at most
  min(Market `maxRowsPerFile`, plan `rowsPerFile`, 2,000) rows.
- No AI in a Login-as-Seller session; the Market's Seller assistant switch, the plan
  (`assistant.seller`) and the kind's feature (`price-list`, `bulk-edit`) are checked on every
  step.
- The hourly job `assistant.purge-change-sets` deletes sets an hour after they expired (rows
  cascade); a conversation's purge takes its sets too.

## Routes

| Route                                                  | Who                                                           | What                                              |
| ------------------------------------------------------ | ------------------------------------------------------------- | ------------------------------------------------- |
| `GET /assistant/own/seller-assistant/change-sets/:id`    | seller session, `assistant.seller-assistant.use`              | The set and the rows the user may change now      |
| `DELETE /assistant/own/seller-assistant/change-sets/:id` | seller session, CSRF, `assistant.seller-assistant.use`        | Discards an open set; 404 for anything else       |

## Source of a saved value

`SELLER_CHANGE_SET_SOURCES_FACADE.sourceOf(context, { changeSetId, target, saved })`: the saving
module passes the request's `X-Change-Set-Id` tag (unverified) after its own unit committed.
`assistant` when the caller's own open set suggested exactly that value, `assistant-edited` when
the seller changed it, `manual` otherwise or on any failure. Wiring pricing, inventory and
catalog's save paths to it is a later phase 1 PR.

## Audit

`assistant.change-set.created` on the conversation: kind, row counts by kind, withheld rows and
expiry. Never a value, a product or text.

Bulk edit in plain language (phase 2) makes `bulk-edit` sets through the tool `propose_offer_changes`: see `bulk-edit.md`.
