# tax: notes

What the code does and what later slices rely on. The design is `docs/design/domain/tax.md`; admin
strategies are ADR-0039.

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
  GST-free goods too; switching it off brings the per-category rates back. The local loaders
  (`scripts/ops-data`, `scripts/demo-seed`) and the pilot create no strategy, so they run on the
  built-in one and their GST-free goods now carry no GST.
- Placed orders keep the rate frozen on them. Their `tax_strategy_id` is null for the built-in
  strategy of both times: read the line's frozen rate, never the strategy, to tell them apart.
- `builtInCategoryRatesBps` of `GET /tax/admin/strategies` is new; the panel shows one rate for an
  older API that does not send it.
- The AU rates are not tax advice: they wait for the tax adviser's written answer.
