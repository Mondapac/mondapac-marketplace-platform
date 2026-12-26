# config/market-map

The light map index of each Market (ADR-0074 decision 4), generated and never edited by hand:

```
node scripts/market-map/build-market-map.mjs AU
```

`<MARKET>.json` says, for every postcode that has a shape, its region (by `shipping.postcodeRegions` of
`config/markets/<MARKET>.json`), the point that stands for it on a map ([longitude, latitude]) and the
council that covers the largest part of its area. A postcode without a shape (a PO box) has no entry:
its sellers are counted as "not on the map". The API reads it with `loadMarketMapFile`
(`apps/api/src/platform/market-config/market-map-file.ts`).

The same run writes the shapes the admin panel draws, `apps/admin/public/market-map/<MARKET>/`:
`outline.json` (each region's outline, with the `box` of its postcodes: west, south, east, north) and
one `<REGION>.json` of postcode shapes per region (`all.json` in a Market without regions). `outline.json` is the
list of the files that exist: a region of `shipping.postcodeRegions` in which no postcode has a shape is not in it,
has no file, and appears in the page's tables only.

Not supported yet: a region with land on both sides of the 180° meridian (New Zealand with the Chatham Islands). The
script stops with a message.

Run it after a change of `config/postal-areas`, `config/council-areas` or `shipping.postcodeRegions`;
`pnpm boundaries` (CI) compares the committed files with their sources.

Sources and licences travel in each file (`sources`, `attribution`) and in the NOTICE files of the two
source folders. AU: Australian Bureau of Statistics (postcodes) and Geoscape Australia through Geoscience Australia
(councils), both CC BY 4.0. The credit must be visible on the map.
