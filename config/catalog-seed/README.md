# Catalog seed per Market

One `<MARKET>.json` per Market: the starter category tree and attribute set that the catalog
seed jobs (`catalog.seed-category-tree`, `catalog.seed-attributes`) create at worker start
(catalog design 7.2). A run only creates what is missing, and every name passes the claim-text
check first, so names must not contain a certification claim word.

Shape: `{ market, categories: SeededCategory[], attributes: { definitions, families } }`; the
types are `SeededCategory` and `SeededDefinition`/`SeededFamily` in
`apps/api/src/modules/catalog/application/ports/`. A file that does not parse stops the
start-up.

`AU.json` holds the default category tree the owner approved on 2026-12-22 (10 departments, 46
groups, 146 categories, 4 subcategories): an empty AU database gets the whole tree, active, at the
first worker start. A category may carry a `shortDescription` (300 characters) and `keywords` (20
of 40 characters) per locale, the limits of the tree editor. A run never changes, moves or removes a
category that exists, so on a database seeded with an older tree the old categories stay beside the
new ones until an admin archives them, and a slug an admin renames is created again by the next run:
rename the category in this file too.

`cultures` (optional, multi-culture package 1, ADR-0047): the first cultures of the Market, created
by the `catalog.seed-cultures` job when missing and never overwritten. Each has a fixed `code`,
`displayOrder`, an optional `requiredCertificationType` (a type code that
`config/certification-seed/<MARKET>.json` creates), an optional `badgeColour` token, `isDefault`
(applied only while the Market has no default) and `names` (`locale`, `name`, `description`; the
Market's default locale needs both). Seeded codes and texts go through the claim-term matcher like every other write and fail closed, so a culture is never named after a certification (halal is shown only by the certification badge).

`attributes.definitions` may set `canBeFilter` (buyers may filter by it where a category lists it).
`attributes.families` are the feature sets. One with `names` must pass the admin editor's rules: the
`core` group first (brand required, country of origin, manufacturer), an optional whole `food-facts`
group second, names on every group and a `level` on every attribute. At most the Market's
`maxVariantAttributes` (AU 2) of a set may be variant options, so the two a buyer picks by vary and
the rest are information and filters. The sets of `AU.json` come from the owner's approved workbook
of 2026-12-22. Which category uses which set is not seeded: an admin links it on the category page.

Left for later (register: `docs/future-enhancements`): the attribute "feeding" (grass-fed, grain-fed)
is a claim and waits for its certificate rule; the storefront has no picture of its own for the
department Freezer; the link from a department to its feature set and filters is not seeded, so a
hosted launch sets it in the admin panel.
