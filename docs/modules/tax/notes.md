# tax: notes

What the code does and what later slices rely on. The design is `docs/design/domain/tax.md`; admin
strategies are ADR-0039, amended by ADR-0073.

## The tax follows the seller's registration (tax section PR 0.4, ADR-0073 decision 2, 25 Dec 2026)

- Every line of `calculateTax` names its supplier. A `seller` line follows that seller's registration
  period in force at the server's clock: registered, the rate of its category; not registered, 0; no
  period, the same rate as before and "unknown" (null) in the answer, never "no". A `platform` line, the
  delivery Mondapac books, keeps the strategy's default rate whatever the seller is. A seller's own flat
  delivery fee, when one exists, must be a `seller` line.
- `tax` reads the registration itself, from `sellers`' restricted contract
  `seller-tax-registration.contract.ts` (yes, no or none, and an opaque period id; no number, no date),
  outside its own unit and at one reading of the clock, in batches of 100. A failed read refuses the
  whole call with `tax.seller-registration-unavailable`: checkout places no order, the cart shows no
  included tax and a seller's preview shows no figure.
- Checkout asks twice with the same lines and suppliers (before and after the discounts) and refuses
  with `ordering.check-unavailable` when the strategy, any rate (the deliveries' too), any seller's
  registration or its period differ. The buyer can simply try again.
- `ordering.seller_orders` freezes `seller_registered` and `registration_period_id` from that answer,
  both or neither (CHECK). Older orders keep null = unknown; nothing is backfilled, and a node of the
  release before writes null too, so a mixed release is safe. Order: migrations, then API and worker.
- Refunds and the commission work from the frozen rate and tax, so they need no change: $11.00 from an
  unregistered seller holds no GST and pays $1.65 commission, from a registered one $1.00 and $1.50.
- `categoryRates` answers a seller session only, for the seller of the session (it was open to a
  customer, who never used it).
- `pnpm boundaries` now has `seller-tax-registration-contract-is-for-tax` and
  `tax-is-only-for-its-callers`: a new module that needs tax is a decision with a security review.
- Taxing an unregistered seller at 0 is ADR-0073's assumption until the tax adviser confirms it.

## The built-in strategy has a rate per tax category (tax section PR 0.2, 25 Dec 2026)

- `tax.categoryRatesBps` in the Market file names the rate of every `catalog.taxCategories` code (AU:
  `taxable` 1000, `gst_free` 0). `tax.defaultRateBps` is only the rate of a line in no category, such
  as a delivery. Before, the built-in strategy was one flat rate, so GST-free goods paid 10 % and the
  commission base, which has the line's tax taken out, was too low.
- The API refuses to start when a tax category has no rate or a rate names an unknown category. A new
  category in `catalog.taxCategories` therefore needs its rate in the same change.
- `TaxSettings.builtIn` is the one source of these rates for every path: `calculateTax` (checkout),
  `categoryRates` (previews) and the included tax of a cart.
- A strategy an admin activated still wins, whatever its kind. An active `flat-rate` strategy taxes
  GST-free goods too; switching it off brings the per-category rates back. No loader
  (`scripts/ops-data`, `scripts/demo-seed`, the pilot data) or migration creates a strategy, so on
  their data GST-free goods now carry no GST. Where a person may have activated one, look in
  Settings > Tax: a row in force with one flat rate keeps taxing them.
- The Market file and the code ship, and roll back, together: the section is a strict object, so new
  code refuses the old file and old code the new one.
- Placed orders keep the rate frozen on them. Their `tax_strategy_id` is null for the built-in
  strategy of both times: read the line's frozen rate, never the strategy, to tell them apart.
- `builtInCategoryRatesBps` of `GET /tax/admin/strategies` is new; the panel shows one rate for an
  older API that does not send it.
- Still estimated at the default or provisional rate, never charged: an admin's promotion test cart
  and the sample of a seller's own discount, which does follow the seller's registration (FE-20261225-promotion-previews-category-rate). A stored
  by-category strategy that leaves a category out taxes it at its own default
  (FE-20261225-tax-strategy-names-every-category).
- The AU rates are not tax advice: they wait for the tax adviser's written answer.

## A seller's registration can be recorded and corrected by an admin (tax section PR 0.5, 25 Dec 2026)

- `sellers` owns it (`docs/modules/sellers/notes.md`, "The GST card"). `tax` still reads `taxProfileOf` as of an
  instant; a corrected period is left out there, so an old instant can answer differently after a correction.
- Orders are not recomputed. Whoever issues documents for old orders must use what is frozen on the order, or decide
  about the difference: the change records how many paid orders lie in the changed time.

## The sellers' tax is recorded for the report (tax section PR 2.1, 26 Dec 2026)

`reporting` keeps the frozen tax and the frozen registration of every paid seller order and succeeded refund of goods, on the
seller's own day. It asks `tax` for nothing. Rules and what PRs 2.2 and 2.3 need: docs/modules/reporting/notes.md, "Sellers' tax per
sale and refund".
