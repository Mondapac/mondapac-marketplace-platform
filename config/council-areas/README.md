# config/council-areas

Council boundaries, one folder per Market (ADR-0074 decision 5). `scripts/market-map/build-market-map.mjs`
reads them to say which council each postcode belongs to; nothing reads them at run time. A Market
without a folder has no council table on the seller map, and everything else works.

| Market | File | Source | Licence |
|---|---|---|---|
| AU | `AU/council-areas.geojson` | Geoscience Australia (Digital Atlas of Australia): Local Government Area, Geoscape Administrative Boundaries, May 2025 | CC BY 4.0 |

The full notice travels with the data in `AU/NOTICE.md`. The licence stands in the service's own description
("Geoscience Australia is providing this data to the public under a Creative Commons Attribution 4.0 license"), read on
26 December 2026.

564 areas, about 7 MB; 512 of them hold a postcode. Canberra and Norfolk Island (2899) have no council here, so their postcodes have none. A postcode
across a border goes by area, not by people: 2611 (Weston Creek in Canberra, and much of the mountains) falls to
Snowy Valleys Council, and 2880 (Broken Hill, and the outback around it) to "Unincorporated - Far West Area".

## Making or replacing a file

```
node scripts/market-map/fetch-council-areas.mjs AU
node scripts/market-map/build-market-map.mjs AU
```

The first needs the source host (AU: `services-ap1.arcgis.com`) and `npx` (mapshaper, pinned in the script). Run it only
to adopt a new edition or to add a Market, and review the diff (one council per line) in a pull request.

## Format

`<MARKET>/council-areas.geojson`: a GeoJSON FeatureCollection with the extra members `market` and `source` (`name`,
`licence`, `attribution`, `url`). Each feature has `code` and `name` (texts) and a Polygon or MultiPolygon in
WGS 84; leave out entries without a place ("No usual address"), the script refuses them. `test/fixtures/council-areas/ZZ` is an example. Put a `NOTICE.md` beside it (required), as `config/postal-areas/AU` does,
then run `node scripts/market-map/build-market-map.mjs <MARKET>`.
