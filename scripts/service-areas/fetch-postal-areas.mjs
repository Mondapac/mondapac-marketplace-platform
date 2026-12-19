#!/usr/bin/env node
// Makes config/postal-areas/<MARKET>/postal-areas.geojson, the bundled postal-area shapes the
// ServiceArea outlines are built from (ADR-0060 decision 6). Run once per Market, and again only
// when a new edition of the source is adopted (FE-20261126-service-area-boundary-sources):
//
//   node scripts/service-areas/fetch-postal-areas.mjs AU
//
// It needs the source host (AU: geo.abs.gov.au) and npx (it runs mapshaper, pinned below, to
// simplify the shapes to about 100 m while keeping the border two postal areas share identical in
// both, so outlines join without gaps). Nothing else in the platform calls the source.

import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { POSTAL_AREA_FILE } from './postal-area-file.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAPSHAPER = 'mapshaper@0.8.23';
/** Metres: the outline is a guide on a map, not a delivery rule (the postcode decides). */
const SIMPLIFY_METRES = 100;
/** Degrees, about 11 m. */
const PRECISION = 0.0001;
const PAGE = 100;

const SOURCES = {
  AU: {
    name: 'ABS ASGS Edition 3 (2021) Postal Areas (POA)',
    licence: 'CC BY 4.0',
    attribution: 'Based on Australian Bureau of Statistics data, CC BY 4.0, simplified',
    url: 'https://geo.abs.gov.au/arcgis/rest/services/ASGS2021/POA/MapServer/0',
    field: 'poa_code_2021',
  },
};

async function fetchAll(source) {
  const counted = await fetch(`${source.url}/query?where=1%3D1&returnCountOnly=true&f=json`);
  if (!counted.ok) throw new Error(`${source.url} answered ${counted.status}`);
  const { count } = await counted.json();
  const features = [];
  let seen = 0;
  for (let offset = 0; ; offset += PAGE) {
    const query = new URLSearchParams({
      where: '1=1',
      outFields: source.field,
      outSR: '4326',
      // Rounded at the source, so the border two postal areas share has the same vertices.
      geometryPrecision: '5',
      returnGeometry: 'true',
      orderByFields: 'objectid',
      resultOffset: String(offset),
      resultRecordCount: String(PAGE),
      f: 'geojson',
    });
    const answer = await fetch(`${source.url}/query?${query}`);
    if (!answer.ok) throw new Error(`${source.url} answered ${answer.status}`);
    const page = await answer.json();
    seen += page.features.length;
    // Non-spatial codes (no usual address, migratory) have no geometry and are left out.
    for (const feature of page.features) {
      if (feature.geometry === null) continue;
      const code = feature.properties[source.field];
      if (typeof code !== 'string' || !/^[A-Z0-9]{1,10}$/u.test(code)) {
        throw new Error(`unexpected postal area code ${JSON.stringify(code)}`);
      }
      features.push({
        type: 'Feature',
        properties: { code },
        geometry: feature.geometry,
      });
    }
    console.log(`${features.length} postal areas`);
    if (page.features.length === 0 || seen >= count) {
      // A server that capped a page below PAGE must not leave the file short.
      if (seen !== count) throw new Error(`read ${seen} postal areas, the source has ${count}`);
      return features;
    }
  }
}

async function main() {
  const market = process.argv[2];
  const source = SOURCES[market ?? ''];
  if (source === undefined)
    throw new Error('usage: fetch-postal-areas.mjs <MARKET>, for example AU');
  const work = mkdtempSync(path.join(tmpdir(), 'postal-areas-'));
  try {
    const raw = path.join(work, 'raw.json');
    const simplified = path.join(work, 'simplified.json');
    writeFileSync(
      raw,
      JSON.stringify({ type: 'FeatureCollection', features: await fetchAll(source) }),
    );
    // Fixed arguments, no shell. The version is pinned; this is a manual, reviewed step (the result
    // is checked in through a pull request), so mapshaper is not a dependency of the platform.
    execFileSync(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      [
        '--yes',
        MAPSHAPER,
        '-i',
        raw,
        'snap',
        '-simplify',
        `interval=${SIMPLIFY_METRES}`,
        'keep-shapes',
        '-o',
        simplified,
        `precision=${PRECISION}`,
        'format=geojson',
      ],
      { stdio: 'inherit' },
    );
    const { features } = JSON.parse(readFileSync(simplified, 'utf8'));
    features.sort((a, b) => (a.properties.code < b.properties.code ? -1 : 1));
    const { name, licence, attribution, url } = source;
    const head = JSON.stringify({
      type: 'FeatureCollection',
      market,
      field: 'poa',
      source: { name, licence, attribution, url },
    }).slice(0, -1);
    // One feature per line: a later edition shows as a readable diff.
    const lines = features.map((feature) =>
      JSON.stringify({
        type: 'Feature',
        properties: { poa: feature.properties.code },
        geometry: feature.geometry,
      }),
    );
    const target = path.join(ROOT, 'config/postal-areas', market, POSTAL_AREA_FILE);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, `${head},"features":[\n${lines.join(',\n')}\n]}\n`);
    console.log(`wrote ${path.relative(ROOT, target)}: ${features.length} postal areas`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
