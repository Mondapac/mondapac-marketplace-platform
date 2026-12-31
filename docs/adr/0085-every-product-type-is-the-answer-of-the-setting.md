# ADR-0085: "Every product type" is the seller's setting, not a placeholder

Status: Accepted (31 December 2026). Ali (CTO) and Hassan (security) in the review of PR 2733. Amends ADR-0031
decision 4a for one port only.

## Context

- ADR-0031 refuses a production start while a placeholder is bound, or an interim answer that is wider than the
  final rule (decision 4a). One such answer is left: `sellers.allowedProductTypesOf`. So no server can start.
- SEL-12 says: an admin sets the allowed product types of each seller, **default: all**. It has priority P1.
- The answer reads the real setting of the seller (`all_product_types_allowed`): on gives every type, off gives
  none, an unknown seller or an error is refused. Every new seller has it on. Only the admin control that turns
  it off and lists single types is missing (sellers slice 14).
- The Market has two product types today, `simple` and `configurable`. They describe the form of a product, not
  what may be sold. What may be sold is decided elsewhere: approval of the seller, categories, certificates and
  the review of products.

## Decision

1. The binding loses its `@PermissiveInterim` mark. Its answer is SEL-12's own default, not a guess.
2. Decision 4a stays for every other port. The start-up check stays as it is, and the pinned list of
   `app.e2e.spec.ts` is now empty.
3. When a Market gets a product type that not every seller may use, slice 14 is built first
   (FE-20261231-allowed-product-types-per-seller). `test/market-product-types.spec.ts` fails when a Market file
   lists a third type.

## Consequences

- A server can start. Until slice 14 an admin cannot narrow the product types of one seller. The way to stop a
  seller stays: pause the products or suspend the seller.

## Alternatives considered

- **Build slice 14 first:** a new admin screen, an event and a re-check of offers, for a choice between two forms of a
  product. No first sale needs it.
- **Start with `NODE_ENV=development`:** it would also allow the public stand-in keys. Never on a server.
