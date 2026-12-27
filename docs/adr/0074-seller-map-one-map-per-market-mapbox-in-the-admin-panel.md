# ADR-0074: Seller Map: One Map per Market, Mapbox in the Admin Panel, Light Map Files

**Status:** Accepted, 2026-12-25 (owner decision). The project owner chose the Mapbox street map, asked for a
page that is ready for other states and other countries, chose its own page in the Analytics menu, and said
«ساخت» (build), all on 2026-12-25 (design `design/admin/seller-map/seller-map-v3-fa.html`, project files).
Reviewed on the pull request that carries this text (reviewers listed there).
**Amends:** ADR-0048 "Buyer Site Map: Mapbox GL" (`0048-buyer-site-map-mapbox-gl.md`; it covers the buyer site only; decision 3 adds the admin panel).
**Amended by:** ADR-0080 (2026-12-27; the panel's token and styles can be saved in Settings > Connections. The proxy asks the
API for them and for the Market's switch in one read, so the policy of a Market whose switch is off stays closed: the last two
sentences of decision 3.4 no longer apply).
**Makes one named exception to:** ADR-0009 decision 6 (no personal data in the audit log), decision 7.3.
**Applies, without a change:** ADR-0002, ADR-0003, ADR-0018 (a map never joins Markets), ADR-0050, ADR-0060 decision 6.

## Context
The admin wants to see where sellers are, which of them sell and where sellers are missing. The figures live
in three modules, the full postal-area file is 11 MB (about 55 MB of heap once parsed), and only the
buyer site has a map. A seller's postcode beside the shop's name, or the sales of a postcode with one shop,
says something about one person.

## Decision

### 1. One map per Market, up to four levels
1. Country, region (state), service area, postcode. A map shows one Market. Sellers, orders and admin
   accounts belong to a Market (ADR-0018) and a Market's data may have to stay in its region (ADR-0003), so
   there is no map of several countries. A world page with totals only would need its own ADR.
2. A seller has one place at each level: the postcode, then its **region by the Market's postcode ranges**
   (`shipping.postcodeRegions`), then the service area of the postcode, then the council. An area that spans two
   regions is therefore counted in each region with that region's sellers. Outside every area is a row of its own.
   A postcode in no council is a row of its own too, "Outside every council", when the Market has a council table.
3. **A seller counts at the deepest level their postcode gives.** Every total equals the rows below it plus the
   remainder "not on the map", and the remainder is:
   - at country level: sellers with no postcode, or with one in no region range (in a Market without regions: with no
     postcode, or with one that has no shape and is in no area);
   - at region, area and council level: that group's own sellers whose postcode has no shape (a PO box such as
     4001). They are inside the group's total, and inside its region and country, so nobody is counted twice.

   The "Outside" rows hold only sellers whose postcode has a shape. One without a shape is in the remainder of the
   deepest group it belongs to. An area that spans two regions is opened within one region, with that region's sellers.

   The notice under the map may give every seller without a circle in the current view as one figure. It is a
   separate figure, not a term of the sum. These sellers are linked at every level, never dropped.
4. **Which postcode:** of an approved or suspended seller, the one of the approved revision; of a seller waiting for
   the first approval, the one of the submitted revision. A saved but unsent change of address moves nobody. A
   revision from before the column has none: that seller has no postcode here and is not on the map.
5. An answer carries its own level only, so the page stays light with thousands of sellers.

### 2. What a country says is configuration
The Market section `sellerMap` holds the country's name, what a region, a council and a postcode are called, the
regions' names, the two Coverage distances with their unit, and the Mapbox switch. A Market without regions has
no region level; one without a council label or a council file has no council table; one without the section has no map.
Code holds no place name, colour of a place or distance, and tests run the invented Market ZZ as well.

**"A new country is data only" holds for postcodes of a fixed length without spaces.** UK-style codes need code
first: the ranges of `postcode-regions.ts` compare codes of one length, character by character.
**It also stops at the 180° meridian.** A region with land on both sides of it (New Zealand with the Chatham Islands)
would get a box around the whole globe. The script refuses such a region with a message; that Market's slice adds it.

### 3. Mapbox in the admin panel
1. The page draws the street map with Mapbox GL JS by the rules of ADR-0048: a pinned version, loaded only when
   the page opens, the CSP build with its worker from our own origin, a public token of its own (`sk.` refused),
   the attribution visible. The panel's token is its own variable, limited to the panel's domain in the Mapbox account.
2. `connect-src` gains `api.mapbox.com` and `events.mapbox.com` **only** for the map's exact page and the worker
   file, and only with a valid token. Both need it: the page's CSP covers the page, and the worker obeys the CSP of
   its own response. `worker-src 'self'` is written out, without `blob:`. No Mapbox host is allowed for scripts, styles
   or images. A CSP belongs to the document, so links to and from the page are full page loads.
3. Mapbox gets the admin's IP address, the viewed area and a random browser id. It never gets a seller's name,
   postcode, status or sales as data: our server sends them to the browser, which draws the circles itself. The viewed
   area can still show which suburb an admin looks at. Admins are told what Mapbox receives and that it may cache tiles.
4. `sellerMap.mapboxEnabled` is **off unless the Market says so**, and a new Market says so only after its legal
   check is recorded. It is a configuration value, not a panel setting. Australia: on. Off, without a token or
   when Mapbox fails, the page draws the plain map from our own files, and every figure and list still works.
   The token reaches the page only when the switch is on **and** the token is valid; a switch that cannot be read is
   off. `proxy.ts`, which writes the CSP, does not read Market settings, so a deployment whose Market is off must have
   no token: a line of the deploy checklist.
5. A circle sits on the postcode's point, never on an address. There are no pins, and zoom stops at suburb size.

### 4. Light files, built once
1. `scripts/market-map/build-market-map.mjs` builds from the bundled postal areas, and `pnpm boundaries` fails
   in CI when a committed file differs from what its source gives:
   - `config/market-map/<MARKET>.json`: region, point and council of each postcode, for the API (`loadMarketMapFile`);
   - `apps/admin/public/market-map/<MARKET>/`: `outline.json` (the regions' outlines, each with the box of its
     postcodes) and one file of postcode shapes per region, served by the panel's own site.
2. A region's file loads when the admin goes there. Near a border the neighbour's file loads too, chosen by the
   boxes. The shapes of all regions are simplified together, so neighbours in two files share one border.
3. The files hold public geography only: no seller, no figure, no secret. They need no sign-in.
4. The full postal-area file is never read for a map.

### 5. Councils
1. Council shapes come from an official open source, committed under `config/council-areas/<MARKET>/` with a
   NOTICE, as the postal areas are. They are simplified: right for grouping counts, never for a legal question.
2. A postcode belongs to the council that covers **the largest part of its area**, and to none when at least half of it
   is in no council. The one table that says so is in the index file; nobody works it out again.
3. **Australia:** Local Government Areas of Geoscape's Administrative Boundaries, given to the public by Geoscience
   Australia (Digital Atlas of Australia) under CC BY 4.0, edition of May 2025, read on 2026-12-26. The first choice,
   the statistics bureau's edition, could not be fetched: its site was closed until 4 January 2027. Areas without a
   council of their own ("Unincorporated") are in the source and keep its name; Canberra and Norfolk Island have none.

### 6. Where the figures come together
`dashboard` joins (ADR-0050). `sellers` gives id, postcode, status and activity in bulk; `reporting` gives totals
per seller. `reporting` already imports `sellers`, so `sellers` never imports it back. Only `sellers` reads
identity's seller-access contract. No module gets a table for the map.

### 7. Who sees what
No new permission key. The server leaves out what the session may not see; hiding it in the panel is not enough.

| What | Needs |
|---|---|
| The page, totals down to council | `sellers.seller.view` and `identity.seller-access.view` |
| Selling and Not selling, order counts | also `ordering.order.view` |
| Store names by postcode, circles by postcode, the postcode filter in Sellers | also `sellers.business-details.view` |
| Money | also `commission-payouts.settlement.view` |
| Money by postcode | the money key and `sellers.business-details.view` |
| Coverage, by postcode (PR 6) | `sellers.business-details.view` and `catalog.product.view`; no store name in it |

1. **Small groups.** With the money key but without `sellers.business-details.view`:
   - The rule covers every figure of money in every answer: the headline, regions, areas, councils, "Outside every
     area", "Outside every council" and "not on the map". Money is shown only for five or more selling sellers.
   - Smaller groups, those special rows included, merge into "Other areas"; the next smallest group joins them until
     that row holds five.
   - The merge is the same in every answer for one period and the same data: it is worked out from the unfiltered
     numbers of selling sellers, a tie is broken by the group's fixed code, and no filter, sort order or opened level
     changes it.
   - A group merged into "Other areas" has its money withheld at every level below it too, its own headline and all
     its rows, for the same period; otherwise "Other areas" minus that group would give the small one. The server
     works this out from the levels above, whatever the client says it opened.
   - When five cannot be reached, or the opened group itself has fewer than five, the answer has no money for the
     rows or for the group: withheld and said so, never shown as zero.
   - Clarified in PR 2: a group in which **no seller, whatever its standing, sold anything** is not a small group for a viewer who also holds
     `ordering.order.view`. Its zero is shown and it merges nothing, because that viewer already reads "0 selling"
     beside it. Otherwise seven empty states would swallow the only one with sellers. Without that key it counts as
     small, so that a zero does not tell who sells. Below a withheld or merged group it is withheld like the rest.
   - No filter but the period applies to money: not business activity, not status.
   - Left over, and accepted: two periods that differ by a day, or two readings of a period that still runs, can be
     subtracted, and the same key already shows the
     five best sellers' money in Analytics. The same holds for one period read before and after a postcode moves to
     another service area. The rule keeps the map itself from giving one seller's sales; it does not
     promise more.
   - PR 2 has a test for each of these cases.
2. **A postcode never enters a URL**, and neither does search text: they travel in the body of a POST. Answers are
   `no-store`, errors too. The page size is capped. There is no export of sellers from the map; the file of the Coverage list (PR 6)
   holds postcode, council and distance only. A shared link keeps
   the city, view, period and activity only.
3. Opening a postcode with names writes one audit event: admin, postcode, count. It is written in the read's own unit
   before the names are returned; when it fails, no names are returned. The postcode there is the place the admin
   opened, written without a seller id or a store name. The postcode filter in Sellers writes the same event, and so does an
   export of Sellers with that filter on. It is a named exception to
   `docs/design/data/platform.md` 3.3 (no personal data in the audit log).
4. A seller's culture or nationality is never a filter of this map.

### 8. The seller's clear postcode
`operating_postcode` (ADR-0060 decision 7) stays clear, because the counts group by it without opening an
address. **Its data class is personal**: for a sole trader who works from home, it is where they live. It is
never public, never in application logs, traces or error reports (the audit event of 7.3 is the one record), and
never sent to Mapbox as data. It joins the list of columns that the erasure of an approved
seller must delete or overwrite (`docs/design/data/sellers.md` 10.4).

## Consequences
- A new Australian state needs no code: its postcodes, name and shapes are already here. A new country needs a
  boundary file with a usable licence, its `sellerMap` section and its legal check. Without a boundary file the
  map has no shapes: its sellers have no circle and still count in their region and area.
- Whoever changes a boundary file or `shipping.postcodeRegions` runs the script in the same pull request.
- The repository grows by about 2.6 MB of generated files for Australia; an admin downloads one region at a time.
- Map loads of the panel count toward the same Mapbox allowance as the shop's; the operator sets a usage alert.
- The code cannot check the token's domain limit: it belongs on the deploy checklist.

## Alternatives considered
- **Read the full postal-area file on request:** 55 MB of heap per read, or for ever.
- **Vector tiles or a map server of our own:** another service to run, for one page of the panel.
- **One world map:** it needs data of several Markets in one place, against ADR-0003 and ADR-0018.
- **The council with the most people in a postcode:** better in theory, but it needs a second official data set;
  the difference only matters where a postcode crosses a council border.
- **Keep the postcode encrypted and group in memory:** every map read would open every seller's address.
