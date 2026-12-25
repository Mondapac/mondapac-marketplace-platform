# config/council-areas

Council boundaries, one folder per Market (ADR-0074 decision 5). `scripts/market-map/build-market-map.mjs`
reads them to say which council each postcode belongs to; nothing reads them at run time. A Market
without a folder has no council table on the seller map, and everything else works.

**No Market has a file yet.** For AU the source is chosen and its licence allows our use, but it could
not be downloaded: the Australian Bureau of Statistics and data.gov.au are both closed until 4 January 2027
(FE-20261225-seller-map-council-boundaries). A copy from an unofficial site was not taken.

| Market | Source | Licence |
|---|---|---|
| AU (to come) | Australian Bureau of Statistics, ASGS Edition 3, Local Government Areas | CC BY 4.0 |

Official places of the AU source: `https://geo.abs.gov.au/arcgis/rest/services/ASGS2024/LGA/MapServer` and the
data set "ASGS Edition 3 (2021 - 2025) Non ABS Structures" of data.gov.au. The licence stands in the service's own
metadata ("Creative Commons Attribution 4.0 International") and on the data set's page, both read on 25 December 2026.
The bureau says its shapes approximate the legal borders and are for statistical use; grouping seller counts is that.

## Format

`<MARKET>/council-areas.geojson`: a GeoJSON FeatureCollection with the extra members `market` and `source` (`name`,
`licence`, `attribution`, `url`). Each feature has `code` and `name` (texts) and a Polygon or MultiPolygon in
WGS 84; leave out entries without a place ("No usual address"), the script refuses them. `test/fixtures/council-areas/ZZ` is an example. Put a `NOTICE.md` beside it (required), as `config/postal-areas/AU` does,
then run `node scripts/market-map/build-market-map.mjs <MARKET>`.
