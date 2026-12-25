# config/postal-areas

Bundled postal-area shapes, one folder per Market (ADR-0060 decision 6). ServiceArea outlines are
built from these files, so nothing calls an outside map service at run time or in a build.

| Market | File | Source | Licence |
|---|---|---|---|
| AU | `AU/postal-areas.geojson` | Australian Bureau of Statistics, ASGS Edition 3 (2021) Postal Areas (POA) | CC BY 4.0 |

## AU notice (CC BY 4.0)

© Commonwealth of Australia (Australian Bureau of Statistics). The full notice travels with the
data in `AU/NOTICE.md`.

Based on Australian Bureau of Statistics data, ASGS Edition 3 (2021) Postal Areas, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). **Changes made:** shapes simplified to
about 100 m (topology kept, so neighbours still share their border), coordinates rounded to
4 decimals (about 11 m), only the postcode kept as an attribute, and the three codes without a
shape (9494, 9797, ZZZZ) left out. 2 641 postal areas, about 11 MB.

A postal area (POA) is the ABS's approximation of a postcode; rivers and bays belong to no postal
area. The outline is a guide on a map; the postcode decides delivery.

## Making or replacing a file

```
node scripts/service-areas/fetch-postal-areas.mjs AU
```

Needs the source host (AU: `geo.abs.gov.au`) and `npx` (mapshaper, pinned in the script). Run it
only to adopt a new edition (ASGS 2026, FE-20261126-service-area-boundary-sources) or to add a
Market; review the diff (one feature per line) in a pull request. Then rebuild the outlines with
`node scripts/service-areas/build-boundaries.mjs <MARKET>` and the light map files with
`node scripts/market-map/build-market-map.mjs <MARKET>` (ADR-0074; CI fails when they are out of date).

The file format is a GeoJSON FeatureCollection with three extra members: `market`, `field` (the
property that holds the postcode) and `source` (name, licence, attribution, url). Read it with
`loadPostalAreaFile` (`apps/api/src/platform/market-config/postal-area-file.ts`) or
`scripts/service-areas/postal-area-file.mjs`.
