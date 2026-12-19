#!/usr/bin/env node
// Builds config/service-area-boundaries/<MARKET>.json: the outline of each ServiceArea, made from
// the official postal-area shapes of exactly the postcodes the area lists in
// config/service-areas/<MARKET>.json. The storefront's Deliver to map draws it.
//
//   node scripts/service-areas/build-boundaries.mjs AU
//
// Re-run it whenever an area's postcodes change: the API refuses to start when a boundary was
// built from a postcode list that is not the area's current one.
//
// Shapes come from the Market's bundled postal-area file, config/postal-areas/<MARKET>/
// postal-areas.geojson (ADR-0060 decision 6; AU: ABS ASGS Edition 3 (2021) POA, CC BY 4.0,
// simplified), so this runs offline in any container. A Market without that file has no boundary
// file, and its map shows no area outline. scripts/service-areas/fetch-postal-areas.mjs makes the
// bundled file.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dissolve, simplify } from './boundary-geometry.mjs';
import { readPostalAreaFile, postalAreasFor } from './postal-area-file.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** About 100 m: the outline is a guide on a map, not a delivery rule (the postcode decides). */
const TOLERANCE_DEGREES = 0.001;
/** Islands and slivers under about 1 km² are left out. */
const MIN_AREA_SQUARE_DEGREES = 0.0001;
/** About 11 m. */
const DECIMALS = 4;

async function main() {
  const market = process.argv[2];
  if (!/^[A-Z][A-Z0-9_]{1,7}$/u.test(market ?? '')) {
    throw new Error('usage: build-boundaries.mjs <MARKET>, for example AU');
  }
  const postal = readPostalAreaFile(path.join(ROOT, 'config/postal-areas', market));
  const config = JSON.parse(
    readFileSync(path.join(ROOT, 'config/service-areas', `${market}.json`), 'utf8'),
  );
  const areas = [];
  for (const area of config.areas) {
    const features = postalAreasFor(postal, area.postcodes);
    const polygons = features.flatMap(({ geometry }) =>
      geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates,
    );
    const coordinates = simplify(
      dissolve(polygons),
      TOLERANCE_DEGREES,
      MIN_AREA_SQUARE_DEGREES,
      DECIMALS,
    );
    console.log(`${area.code}: ${features.length} postal areas, ${coordinates.length} polygons`);
    areas.push({
      code: area.code,
      postcodes: area.postcodes,
      boundary: { type: 'MultiPolygon', coordinates },
    });
  }
  const { name, licence, attribution, url } = postal.source;
  const file = { market, source: { name, licence, attribution, url }, areas };
  const target = path.join(ROOT, 'config/service-area-boundaries', `${market}.json`);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, formatBoundaryFile(file));
  console.log(`wrote ${path.relative(ROOT, target)}`);
}

/** Readable keys, one line per ring: a full pretty-print would be thousands of lines. */
export function formatBoundaryFile(file) {
  const areas = file.areas.map((area) => {
    const polygons = area.boundary.coordinates
      .map(
        (polygon) =>
          `[\n${polygon.map((ring) => `          ${JSON.stringify(ring)}`).join(',\n')}\n        ]`,
      )
      .join(',\n        ');
    return [
      '    {',
      `      "code": ${JSON.stringify(area.code)},`,
      `      "postcodes": ${JSON.stringify(area.postcodes)},`,
      '      "boundary": {',
      '        "type": "MultiPolygon",',
      `        "coordinates": [\n        ${polygons}\n        ]`,
      '      }',
      '    }',
    ].join('\n');
  });
  return [
    '{',
    `  "market": ${JSON.stringify(file.market)},`,
    `  "source": ${JSON.stringify(file.source, null, 2).replace(/\n/gu, '\n  ')},`,
    `  "areas": [\n${areas.join(',\n')}\n  ]`,
    '}',
    '',
  ].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
