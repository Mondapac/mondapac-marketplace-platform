# tax: notes

What the code does and what later slices rely on. The design is `docs/design/domain/tax.md`; admin
strategies are ADR-0039, amended by ADR-0073.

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
  and the sample of a seller's own discount (FE-20261225-promotion-previews-category-rate). A stored
  by-category strategy that leaves a category out taxes it at its own default
  (FE-20261225-tax-strategy-names-every-category).
- The AU rates are not tax advice: they wait for the tax adviser's written answer.

## A seller's registration can be recorded and corrected by an admin (tax section PR 0.5, 25 Dec 2026)

- `sellers` owns it (`docs/modules/sellers/notes.md`, "The GST card"). `tax` still reads `taxProfileOf` as of an
  instant; a corrected period is left out there, so an old instant can answer differently after a correction.
- Orders are not recomputed. Whoever issues documents for old orders must use what is frozen on the order, or decide
  about the difference: the change records how many paid orders lie in the changed time.
