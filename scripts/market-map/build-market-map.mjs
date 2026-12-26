#!/usr/bin/env node
// Builds the light map files of a Market from its bundled shapes (ADR-0074 decision 4). The seller
// map of the admin panel reads these; the full postal-area file (AU: 11 MB) is never read for a map.
//
//   node scripts/market-map/build-market-map.mjs AU       writes the files
//   node scripts/market-map/build-market-map.mjs --check  fails when a committed file is out of date
//                                                         (every Market; part of `pnpm boundaries`)
//
// In:   config/postal-areas/<MARKET>/postal-areas.geojson
//       config/council-areas/<MARKET>/council-areas.geojson   (optional)
//         with its NOTICE.md
//       `shipping.postcodeRegions` of config/markets/<MARKET>.json   (optional)
// Out:  config/market-map/<MARKET>.json            region, centre and council of each postcode
//       apps/admin/public/market-map/<MARKET>/outline.json     each region's outline and box
//       apps/admin/public/market-map/<MARKET>/<REGION>.json    the region's postcode shapes
//
// A Market without regions has one shapes file, all.json. Offline and without dependencies.
// `--config <dir>` and `--public <dir>` replace the two roots (tests).

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dissolve } from '../service-areas/boundary-geometry.mjs';
import { readPostalAreaFile } from '../service-areas/postal-area-file.mjs';
import {
  boxOf,
  centreOf,
  largestShare,
  polygonsOf,
  shapeArea,
  simplifyShared,
} from './topology.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MARKET = /^[A-Z][A-Z0-9_]{1,7}$/u;
const WHOLE = 'all';

/** A postcode keeps detail in line with its size: a town's stays fine, a desert's is coarse. */
const DETAIL = 0.03;
const FINEST_DEGREES = 0.0005;
const COARSEST_DEGREES = 0.02;
/** The outlines are drawn for a whole country or region only. */
const OUTLINE_DEGREES = 0.02;
const OUTLINE_MIN_SQUARE_DEGREES = 0.01;

const round = (value, decimals = 4) => Number(value.toFixed(decimals));
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** As regionOfPostcode in apps/api/src/platform/market-config/postcode-regions.ts. */
function regionOf(table, postcode) {
  for (const [region, ranges] of Object.entries(table)) {
    for (const [from, to] of ranges) {
      if (postcode.length === from.length && from <= postcode && postcode <= to) return region;
    }
  }
  return undefined;
}

function readCouncils(directory, market) {
  const file = path.join(directory, market, 'council-areas.geojson');
  if (!existsSync(file)) return undefined;
  const data = readJson(file);
  if (data.market !== market) throw new Error(`${file} declares market "${data.market}"`);
  if (!data.source?.licence || !data.source.attribution) {
    throw new Error(`${file}: the source needs a licence and an attribution`);
  }
  if (!existsSync(path.join(directory, market, 'NOTICE.md'))) {
    throw new Error(`${file}: NOTICE.md is missing beside it`);
  }
  const shapes = new Map();
  const names = new Map();
  for (const { properties, geometry } of data.features) {
    const { code, name } = properties;
    if (typeof code !== 'string' || typeof name !== 'string' || shapes.has(code)) {
      throw new Error(`${file}: a council without a code and a name, or listed twice (${code})`);
    }
    // Official lists hold entries without a place ("No usual address"): leave them out of the file.
    if (geometry === null) throw new Error(`${file}: council ${code} (${name}) has no shape`);
    shapes.set(code, polygonsOf(geometry));
    names.set(code, name);
  }
  return { source: data.source, shapes, names };
}

const geometryOf = (polygons) =>
  polygons.length === 1
    ? { type: 'Polygon', coordinates: polygons[0] }
    : { type: 'MultiPolygon', coordinates: polygons };

/** One feature per line, so a new edition shows as a readable diff. */
function collection(head, features) {
  const lines = features.map((feature) => JSON.stringify(feature));
  return `${JSON.stringify({ type: 'FeatureCollection', ...head }).slice(0, -1)},"features":[\n${lines.join(',\n')}\n]}\n`;
}

/** The files of one Market: the index as text, and the shapes files by name. */
function buildMarketMap(configRoot, market) {
  const postal = readPostalAreaFile(path.join(configRoot, 'postal-areas', market));
  const table = readJson(path.join(configRoot, 'markets', `${market}.json`)).shipping
    ?.postcodeRegions;
  const councils = readCouncils(path.join(configRoot, 'council-areas'), market);
  const codes = [...postal.byCode.keys()].sort();
  const full = new Map(codes.map((code) => [code, polygonsOf(postal.byCode.get(code))]));

  const regionByCode = new Map(
    codes.map((code) => [code, table === undefined ? WHOLE : regionOf(table, code)]),
  );
  const homeless = codes.filter((code) => regionByCode.get(code) === undefined);
  if (homeless.length > 0) {
    throw new Error(`${market}: shipping.postcodeRegions has no region for ${homeless.join(', ')}`);
  }
  const regions = [...new Set(regionByCode.values())].sort();
  const codesIn = (region) => codes.filter((code) => regionByCode.get(code) === region);

  const tolerance = new Map(
    codes.map((code) => [
      code,
      Math.min(
        COARSEST_DEGREES,
        Math.max(FINEST_DEGREES, DETAIL * Math.sqrt(shapeArea(full.get(code)))),
      ),
    ]),
  );
  const light = simplifyShared(full, (code) => tolerance.get(code));
  // Of the postcode shapes, not of the outline: it says which files a view needs.
  const boxes = new Map(
    regions.map((region) => [region, boxOf(codesIn(region).flatMap((code) => light.get(code)))]),
  );
  for (const [region, [west, , east]] of boxes) {
    if (east - west > 180) {
      throw new Error(`${market}: region ${region} crosses the 180° meridian, not supported yet`);
    }
  }
  const outlines = simplifyShared(
    new Map(
      regions.map((region) => [region, dissolve(codesIn(region).flatMap((c) => full.get(c)))]),
    ),
    () => OUTLINE_DEGREES,
    OUTLINE_MIN_SQUARE_DEGREES,
  );

  const councilByCode = councils === undefined ? new Map() : largestShare(full, councils.shapes);
  const used = [...new Set(councilByCode.values())].filter((code) => code !== null).sort();
  const credit = ({ name, licence, attribution, url }) => ({ name, licence, attribution, url });

  const index = [
    '{',
    `  "market": ${JSON.stringify(market)},`,
    `  "sources": ${JSON.stringify({
      postalAreas: credit(postal.source),
      ...(councils === undefined ? {} : { councils: credit(councils.source) }),
    })},`,
    `  "councils": {${used
      .map((code) => `\n    ${JSON.stringify(code)}: ${JSON.stringify(councils.names.get(code))}`)
      .join(',')}${used.length > 0 ? '\n  ' : ''}},`,
    '  "postcodes": {',
    codes
      .map((code) => {
        const region = regionByCode.get(code);
        return `    ${JSON.stringify(code)}: ${JSON.stringify({
          region: region === WHOLE ? null : region,
          centre: centreOf(full.get(code)).map((n) => round(n)),
          council: councilByCode.get(code) ?? null,
        })}`;
      })
      .join(',\n'),
    '  }',
    '}\n',
  ].join('\n');

  const head = { market, attribution: postal.source.attribution };
  // The page shows this one line: it credits the councils too, which its tables group by.
  const credits = [postal.source, ...(councils === undefined ? [] : [councils.source])];
  const files = new Map([
    [
      'outline.json',
      collection(
        { ...head, attribution: credits.map(({ attribution }) => attribution).join('; ') },
        regions.map((region) => ({
          type: 'Feature',
          properties: { region, box: boxes.get(region) },
          geometry: geometryOf(outlines.get(region)),
        })),
      ),
    ],
    ...regions.map((region) => [
      `${region}.json`,
      collection(
        { ...head, region },
        codesIn(region).map((code) => ({
          type: 'Feature',
          properties: { postcode: code },
          geometry: geometryOf(light.get(code)),
        })),
      ),
    ]),
  ]);
  return { index, files };
}

function option(name, fallback) {
  const at = process.argv.indexOf(name);
  if (at === -1) return fallback;
  const [, value] = process.argv.splice(at, 2);
  if (value === undefined) throw new Error(`${name} needs a directory`);
  return path.resolve(value);
}

const same = (file, text) => existsSync(file) && readFileSync(file, 'utf8') === text;

function main() {
  const configRoot = option('--config', path.join(ROOT, 'config'));
  const publicRoot = option('--public', path.join(ROOT, 'apps/admin/public'));
  const argument = process.argv[2];
  const check = argument === '--check';
  if (!check && !MARKET.test(argument ?? '')) {
    throw new Error('usage: build-market-map.mjs <MARKET> | --check');
  }
  const indexFile = (market) => path.join(configRoot, 'market-map', `${market}.json`);
  const folder = (market) => path.join(publicRoot, 'market-map', market);
  const list = (directory) => (existsSync(directory) ? readdirSync(directory) : []);

  if (!check) {
    const { index, files } = buildMarketMap(configRoot, argument);
    mkdirSync(path.dirname(indexFile(argument)), { recursive: true });
    writeFileSync(indexFile(argument), index);
    rmSync(folder(argument), { recursive: true, force: true });
    mkdirSync(folder(argument), { recursive: true });
    for (const [name, text] of files) writeFileSync(path.join(folder(argument), name), text);
    console.log(`market map ${argument}: ${files.size - 1} region files`);
    return;
  }

  const wrong = [];
  const markets = list(path.join(configRoot, 'postal-areas')).filter((name) => MARKET.test(name));
  for (const market of markets) {
    const { index, files } = buildMarketMap(configRoot, market);
    if (!same(indexFile(market), index)) wrong.push(indexFile(market));
    for (const [name, text] of files) {
      if (!same(path.join(folder(market), name), text)) wrong.push(path.join(folder(market), name));
    }
    for (const name of list(folder(market))) {
      if (!files.has(name)) wrong.push(path.join(folder(market), name));
    }
  }
  // A Market that lost its shapes must not keep an old map.
  for (const name of list(path.join(publicRoot, 'market-map'))) {
    if (!markets.includes(name)) wrong.push(path.join(publicRoot, 'market-map', name));
  }
  for (const name of list(path.join(configRoot, 'market-map'))) {
    if (name.endsWith('.json') && !markets.includes(path.basename(name, '.json'))) {
      wrong.push(path.join(configRoot, 'market-map', name));
    }
  }
  if (wrong.length > 0) {
    throw new Error(
      `out of date: ${wrong.map((file) => path.relative(ROOT, file)).join(', ')}\n` +
        'Run node scripts/market-map/build-market-map.mjs <MARKET> and commit the result.',
    );
  }
  console.log(`market map files are current (${markets.join(', ')})`);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
