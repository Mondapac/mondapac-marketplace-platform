# ADR-0060: Admin-Managed Service Areas

**Status:** Accepted — 2026-12-18 (owner decision). The project owner chose on 18 Dec 2026
(design "Service areas: add and edit in admin", v2, decision cards Q1 to Q4) that Service areas
are managed in the admin panel, that area outlines come from a postal-area file bundled in the
repository, that sellers' stored area code follows a postcode change, and that fleets are chosen
on the area page; and said «ساخت» (build) for all phases. Drafted from that design; reviewed on
the pull request that carries this text (reviewers listed there).
**Amends:** ADR-0005 decision 7 (a ServiceArea is a record, not configuration); ADR-0008
decision 1 (`config/service-areas/` seeds a new Market only); ADR-0026 decision 6 (ServiceArea
activation is a record with history, as that decision already foresaw, not a Market setting);
ADR-0041 (a deleted name override falls back to the name in the store).
**Relates to:** ADR-0003, ADR-0009 V4, ADR-0054, ADR-0018 decisions 3 to 5 and R11, ADR-0025;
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
   switches live in a database store keyed by `market_id`, `tenant_id` and area `code`, in
   `platform/market-config` (`platform` schema), beside the readers that need it: `ordering`,
   `shipping`, `sellers`, `certification` and `assistant` all ask it, and `platform/` imports no
   module. `config/service-areas/<MARKET>.json` and `config/service-area-boundaries/<MARKET>.json`
   seed a Market once: at boot, under `pg_advisory_xact_lock` per Market and with
   `ON CONFLICT DO NOTHING`, a Market whose store answers "no area rows" is filled from them as
   the system actor, with history and audit rows (the pattern of ADR-0026 decision 4). A read
   error never counts as "no rows". After that the store is the source of truth and the files
   never overwrite it; boot logs a difference. Both files stay as the seed of a new Market (and
   of test stacks); the boundary file is no longer checked against the live postcode list.
   Mojtaba designs the tables; the outline sits in its own table so `areaFor` never reads geometry.
2. **Reading.** Every question (`areaFor`, `sellerMayServe`, the delivery map) reads the store in
   the caller's unit (ADR-0025): no per-process copy, so a committed change is seen by the next
   unit in every process. Fewer than 50 areas per Market are expected; phase 1 sets a latency
   budget and checks the plans of these queries. For a gate question (may this buyer check out
   with delivery, may this seller sign up) a read failure answers "outside every area"
   (fail-closed), as an empty or missing file does today. A use case that **writes** an area code
   (a seller's address save, decision 7) aborts on a read failure and never stores a null code.
   Moving to reads makes callers asynchronous; the I/O stays in application and infrastructure
   code and the domain receives resolved values.
3. **Changing.** Changes are use cases of `sellers`, which already owns the admin Service areas
   page, writing through a platform port (fleet coverage: decision 8). Each change carries
   `ActorContext` and `MarketContext`, is refused in an acting-as session, checks the expected
   version, and writes in one unit the new state, an append-only history row (who, when,
   before, after; ADR-0009 V4) and one audit row. History is INSERT and SELECT only for the
   application role (`mondapac_app`), and a trigger rejects UPDATE, DELETE and TRUNCATE on it,
   as the settings history does. `code` is left out of the column UPDATE grant and guarded by a
   trigger. The current postcode-entry rows may be deleted by the application role (an edit or
   an archive removes them; the history row keeps the before and after); no other table has a
   DELETE grant.
4. **Permissions.** A new protected key `sellers.service-area.manage` (R11, admin second factor
   by in-place step-up, ADR-0018 decision 5) covers creating an area, editing its postcodes and
   region, the two switches and its fleets. `sellers.service-area.edit` stays for names only.
5. **Rules the store enforces.** `code` is set at creation and never changes (sellers, promotions
   and fleets store it). An area is never deleted: archiving turns both switches off, frees its
   postcodes and keeps the code reserved. A new area starts with both switches off. No postcode
   belongs to two areas of a Market: checked in the use case and by the database, where an entry
   is stored as a row (low, high, length), not expanded, and a GiST exclusion constraint
   (`btree_gist`: `market_id WITH =`, `tenant_id WITH =`, `length WITH =`, `int4range ... WITH &&`) refuses an overlapping range;
   the length keeps "0800" apart from "800". Postcodes must match the Market's `postcodePattern`
   and, when the area names a region, lie in that region's `shipping.postcodeRegions`. Switching
   delivery off affects new checkouts only; placed orders keep their area.
6. **Outlines from a bundled file.** The full postal-area dataset of a Market is committed once
   under `config/postal-areas/<MARKET>/` with a notice file naming its source, licence, and the
   change made (AU: ABS ASGS Edition 3 (2021) POA, CC BY 4.0, simplified to about 100 m; credit
   "Based on Australian Bureau of Statistics data, CC BY 4.0, simplified"). The server builds an
   area's outline from that file when the area is saved, refuses an outline over the existing
   20 000-point cap, and stores it with the postcode list it was built from; nothing calls an
   outside service at run time. A Market without a file shows no outline, as today. The file is
   replaced only by a pull request when a new ASGS edition is adopted. The anonymous
   `GET shipping/delivery-area-map` keeps serving only areas open for delivery and not
   archived, and gets a per-origin rate limit (ADR-0054) now that it reads the database.
7. **Sellers follow their postcode.** When an area's postcodes change, each seller's current
   area code (`seller_files.service_area_code`) is recomputed from the seller's operating
   postcode in the same unit. `seller_files` keeps the address only as ciphertext, so phase 4
   adds a clear `operating_postcode` (indexed per Market) written with the address, as business
   file revisions already keep one; a seller whose address can no longer be read (shredded)
   keeps its code and is listed. Revision snapshots (`business_file_revisions.service_area_code`,
   `operating_postcode`) are never rewritten. The admin sees the affected sellers before saving;
   the audit row records their count and ids, each moved seller gets a history row, and a change
   that moves sellers asks for a reason. Locks: before touching any area or seller-file row, an
   area change takes the per-Market area-set advisory lock exclusively (`pg_advisory_xact_lock`)
   and a seller's own address save takes it shared (`pg_advisory_xact_lock_shared`), so address
   saves do not queue behind each other; the key is built from a fixed namespace and the
   Market and tenant (phase 1 names it). The area change then updates the seller files in id order (their
   version bumped). One lock taken first in both paths means no deadlock, and a new area created
   during an address save waits for it, so no stale code is stored. Phase 4 fills
   `operating_postcode` for existing sellers with a system-actor job that decrypts the address
   inside `sellers`, taking the shared lock per batch and recomputing the area code with it; a
   seller left without one is listed and keeps its code, like a shredded one.
8. **Fleet coverage.** Only each fleet's list of areas moves to the store (seeded from
   `config/markets/<MARKET>.json`); fleet contracts, limits and settings stay configuration.
   `shipping`'s carrier policy reads coverage through the platform reader. A fleet that serves
   outside city areas (`outsideCityAreasOnly`, Australia Post) is not chosen per area: its
   configured `serviceAreas` list is not seeded, and phase 5 removes it from the config file.
9. **What stays configuration.** `crossAreaSelling` lanes, holiday calendars, postcode patterns
   and `postcodeRegions` stay in `config/`. Scheduled (future-dated) activation is not part of
   this ADR.
10. **Area names (ADR-0041).** The English name and any configured translation move into the store
   with the area; `sellers.service_area_names` keeps its per-language overrides, and deleting an
   override falls back to the name in the store instead of the configuration file.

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
