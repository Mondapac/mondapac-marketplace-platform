# ADR-0069: Checkout Follows the Market's Week for a Store Without Hours of Its Own

**Status:** Accepted, 2026-12-25 (owner decision). The project owner chose "follow the default hours"
after the second browser try on the real API. Reviewed on the pull request that carries this text.
**Supersedes:** ADR-0064 decision 5, only for what checkout offers a new order.
**Relates to:** ADR-0064 decisions 4 and 6, ADR-0005 (time zones), ADR-0002 (Market configuration).

## Context
ADR-0064 decision 5 kept the answers of before for a seller who never saved hours: the store's page and
the seller panel say "closed on Sunday", while checkout still sells a delivery window on Sunday or in
the night, and a pickup without saying from when. The buyer reads one thing and is sold another.

## Decision
1. **At checkout the Market's week counts as the store's own.** While the Market's switch is on, a store
   on the Market's week is judged by decision 4 of ADR-0064, with no exception: Instant and Same day
   while open, a scheduled window whole inside open time, a pickup with "collect from". This holds
   under Manual and Automatic acceptance.
2. **Deadlines do not change.** The grace of an automatic cancel (ADR-0064 decision 6) stays calendar
   time on the Market's week, unless the store's own special day, closing or pause touches it.
3. **With the switch off nothing changes.**

## Consequences
- Day one of the switch is no longer the same as the day before: a store that never saved hours stops
  selling windows outside the Market's week and, under Automatic acceptance, Instant and Same day too.
  A store that delivers then must save its own hours first; the admin page says so at the switch.
- A Market whose delivery windows all lie outside its week would offer none for these stores. Compare
  the two settings before the switch goes on.
- No data changes and no migration.
