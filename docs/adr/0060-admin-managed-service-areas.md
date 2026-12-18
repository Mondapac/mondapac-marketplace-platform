# ADR-0060: Admin-Managed Service Areas

**Status:** Accepted — 2026-12-19 (owner decision). The project owner chose on 18 Dec 2026
(design "Service areas: add and edit in admin", v2, decision cards Q1 to Q4) that Service areas
are managed in the admin panel, that area outlines come from a postal-area file bundled in the
repository, that sellers' stored area code follows a postcode change, and that fleets are chosen
on the area page; and said «ساخت» (build) for all phases. Drafted from that design; reviewed by
Mohammad (software-architect), Ali (cto), Hassan (security-tester) and Mojtaba
(database-designer) on the pull request that carries this text.
**Amends:** ADR-0005 decision 7 (a ServiceArea is a record, not configuration); ADR-0008
decision 1 (`config/service-areas/` seeds a new Market only); ADR-0026 decision 6 (ServiceArea
activation is a record with history, as that decision already foresaw, not a Market setting).
**Relates to:** ADR-0003, ADR-0009 V4, ADR-0018 decisions 3 to 5 and R11, ADR-0025;
`config/service-areas/README.md`, `config/service-area-boundaries/README.md`, FE-098.

## Context
Today a ServiceArea (code, names, region, postcode set, `sellerOnboardingEnabled`,
`deliveryEnabled`) lives in `config/service-areas/<MARKET>.json`, loaded once at boot by
`ServiceAreaDirectory` (`platform/market-config`). Its outline lives in
`config/service-area-boundaries/<MARKET>.json`, built by `scripts/service-areas/build-boundaries.mjs`
from the ABS web service, which neither the cloud build containers nor the servers can reach.
The admin panel edits only the display names (`sellers.service_area_names`,
`sellers.service-area.edit`). Each fleet's `serviceAreas` list sits in `config/markets/<MARKET>.json`.

So opening a city, or closing delivery in one for a day, needs a developer, a pull request and a
release; changing postcodes needs a manual step outside the cloud; nobody sees which sellers a
postcode change moves out of their area; and the only history is git. ADR-0005 chose
configuration so that a new city needs no code; the owner now wants it to need no release either.

## Decision
1. **A ServiceArea is a record.** Areas, their postcode entries, their outline and the two
   switches live in a database store keyed by `market_id`, `tenant_id` and area `code`.
   `config/service-areas/<MARKET>.json` seeds a Market once: at boot a Market with no area rows
   is filled from its file as the system actor, with history and audit rows (the pattern of
   ADR-0026 decision 4). After that the store is the source of truth and the file never
   overwrites it; boot logs a difference. Mojtaba designs the tables; the store sits beside the
   readers that need it (`platform/market-config`, `platform` schema), since `ordering`,
   `shipping`, `sellers` and `assistant` all ask it and `platform/` imports no module.
2. **Reading.** Every question (`areaFor`, `sellerMayServe`, the delivery map) reads the store in
   the caller's unit (ADR-0025): no per-process copy, so a committed change is seen by the next
   unit in every process. A read failure answers "outside every area" (fail-closed), as an empty
   or missing file does today. Fewer than 50 areas per Market are expected.
3. **Changing.** Changes are use cases of `sellers`, which already owns the admin Service areas
   page, writing through a platform port. Each change carries `ActorContext` and `MarketContext`,
   is refused in an acting-as session, checks the expected version, and writes in one unit the
   new state, an append-only history row (who, when, before, after; ADR-0009 V4) and one audit
   row. The history table is INSERT and SELECT only for `mondapac_api`; no table has a DELETE
   grant.
4. **Permissions.** A new protected key `sellers.service-area.manage` (R11, admin second factor
   by in-place step-up, ADR-0018 decision 5) covers creating an area, editing its postcodes and
   region, the two switches and its fleets. `sellers.service-area.edit` stays for names only.
5. **Rules the store enforces.** `code` is set at creation and never changes (sellers, promotions
   and fleets store it). An area is never deleted: archiving turns both switches off, frees its
   postcodes and keeps the code reserved. A new area starts with both switches off. No postcode
   belongs to two areas of a Market, checked in the use case and by a database constraint.
   Postcodes must match the Market's `postcodePattern` and, when the area names a region, lie
   in that region's `shipping.postcodeRegions`. Switching delivery off affects new checkouts
   only; placed orders keep their area.
6. **Outlines from a bundled file.** The full postal-area dataset of a Market is committed once
   under `config/postal-areas/<MARKET>/` with its source, licence and attribution (AU: ABS ASGS
   Edition 3 (2021) POA, CC BY 4.0, simplified to about 100 m). The server builds an area's
   outline from that file when the area is saved and stores it with the postcode list it was
   built from; nothing calls an outside service at run time. A Market without a file shows no
   outline, as today. The file is replaced only by a pull request when a new ASGS edition is
   adopted.
7. **Sellers follow their postcode.** When an area's postcodes change, each seller's stored area
   code (`seller_files.service_area_code`) is recomputed from the seller's postcode in the same
   change; the admin sees the affected sellers before saving, and each moved seller gets a
   history row.
8. **Fleet coverage.** Only each fleet's list of areas moves to the store (seeded from
   `config/markets/<MARKET>.json`); fleet contracts, limits and settings stay configuration.
   A fleet that serves outside city areas (Australia Post, `outsideCityAreasOnly`) is not chosen
   per area.
9. **What stays configuration.** `crossAreaSelling` lanes, holiday calendars, postcode patterns
   and `postcodeRegions` stay in `config/`. Scheduled (future-dated) activation is not part of
   this ADR.

## Consequences
- Opening, closing or reshaping an area is an admin action with history, audit and step-up, seen
  at once by every process; no release.
- `ServiceAreaDirectory` reads become database reads, so its callers become asynchronous where
  they are not already (phase 1, no behaviour change).
- The repository carries one larger data file per Market; its size is measured when it is
  committed. `scripts/service-areas/build-boundaries.mjs` uses that file instead of the web
  service, so outlines can be rebuilt in any container.
- Build order (design v2): 0 this ADR and the dataset; 1 tables, seed and reads; 2 switches and
  history in admin; 3 add area and edit postcodes; 4 sellers follow; 5 fleets per area.
- Deferred: cross-area lanes in admin, scheduled activation, and a second Market's dataset
  (FE-20261218-service-area-cross-area-lanes-admin, FE-20261218-service-area-scheduled-activation,
  FE-036, FE-057) are recorded in `docs/future-enhancements/`.

## Alternatives considered
- **Switches only in admin, postcodes stay in a pull request** (design option B): smaller, but
  adding a city still needs a developer.
- **Admin form opens a pull request** (option C): still a release, and the server would need
  write access to GitHub.
- **Fetch outlines from ABS at run time:** an outside dependency on save, and the servers cannot
  reach it.
