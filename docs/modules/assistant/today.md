# Seller assistant: the Today card (build phase 3, PR 11 API and PR 12 panel)

Source: the seller assistant design v5, section 7 (flow 3) and section 15 (phase 3). Core rule,
unchanged: "the assistant fills, the seller saves". The card is fixed counts the server reads when
the panel opens. No model is called, nothing is written, and a read does not count against the
month's messages or the daily spend cap.

## The read `GET assistant/own/seller-assistant/today`

Use case `assistant.view-seller-today`, rule `assistant.seller-assistant.use`. Checked in this
order: the seller session (a Login-as-Seller session is refused, R3), the Market's seller assistant
switch (`assistant.off`), the seller's plan through memberships (`assistant.not-in-plan`), the plan
and Market both offering the `today` feature (`assistant.feature-off`), then 30 reads per 10 minutes
per seller (`request.throttled`). The answer is `Cache-Control: no-store`:

| Field                | What                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------- |
| `offers.drafts`      | Drafts the seller has not submitted.                                                  |
| `offers.inReview`    | Offers waiting for the first review (`pending-first-publish`).                        |
| `offers.changesNeeded` | Offers sent back with changes to make.                                              |
| `offers.badgePaused` | Published Offers that are off sale with the cause `tag-suspended`.                    |
| `offers.capped`      | The scan of off-sale Offers stopped at 500: `badgePaused` is "or more".               |
| `stock.low`, `stock.out` | Sell units running low or out of stock.                                           |
| `stock.capped`       | The scan stopped at 500 units: the counts are "or more".                              |
| `asOf`               | When the counts were read.                                                            |

`offers` or `stock` is `null` when the seller has no right to read it: every count runs through the
owning module's own use case with the caller's `CallContext` unchanged (R3), so that module's
permission and ownership checks decide. catalog's seller-assistant facade gained `ownTodayOffers`
(the Offers list's status counts, then pages of 100 of published Offers that are not on sale) and
inventory's gained `ownLowStockCounts` (pages of 100 of the dashboard's low-stock list). Both stop at
500 and say so.

## Not built in this phase (future enhancements register)

Rows of the design that need data no module gives a seller yet: "specials end tomorrow" (pricing has
no seller-scoped read of specials by end date) and "not updated for 90 days" (no read of when an
Offer's price or stock last changed). "Almost ready" drafts are counted as plain drafts because
catalog has no readiness read. The model's one-line explanation of a row is not built. Each is an
`FE-20261209-seller-assistant-today-*` row.

## The card in the seller panel (PR 12)

At the top of the assistant panel, above the questions, when the plan and Market offer the `today`
feature and the panel works (`available`, `limit-reached` or `paused`). It is read once each time the
panel opens (`GET today`, through the panel's allow-listed BFF) and is hidden once a conversation has
started. One line each, only for what needs the seller: drafts, Offers in review, Offers that need
changes, sizes out of stock, sizes running low, Offers off sale with a paused certification tag; a
capped count reads "N or more". With nothing waiting it says so; a failed read shows "Today didn't
load" with Try again and leaves the panel working. Offer rows lead to the Offers list (its tabs hold
the stages; the list has no URL filter yet), the paused-tag row to Settings > Certificates, and stock
rows have no page to lead to. Screenshots: `design/seller-assistant/phase3-pr12-shots/`; harness
`apps/seller/test/assistant-shots` (scenarios `today-empty`, `today-failed`).
