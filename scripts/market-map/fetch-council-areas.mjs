#!/usr/bin/env node
// Makes config/council-areas/<MARKET>/council-areas.geojson, the council boundaries the seller map
// groups postcodes by (ADR-0074 decision 5). Run once per Market, and again only to adopt a newer
// edition of the source:
//
//   node scripts/market-map/fetch-council-areas.mjs AU
//
// It needs the source host (AU: services-ap1.arcgis.com) and npx (it runs mapshaper, pinned below,
// to join the parts of a council and to simplify the shapes to about 100 m, as the postal areas
// are). Nothing else in the platform calls the source.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAPSHAPER = 'mapshaper@0.8.23';
const SIMPLIFY_METRES = 100;
/** Degrees, about 11 m. */
const PRECISION = 0.0001;
const PAGE = 100;

const SOURCES = {
  AU: {
    name: 'Local Government Area, Geoscape Administrative Boundaries (Digital Atlas of Australia)',
    licence: 'CC BY 4.0',
    attribution:
      'Administrative Boundaries © Geoscape Australia, from Geoscience Australia, CC BY 4.0, simplified',
    url: 'https://services-ap1.arcgis.com/ypkPEy1AmwPKGNNv/ArcGIS/rest/services/LGA/FeatureServer/9',
    code: 'lga_pid',
    label: 'lga_name',
  },
};

async function ask(url, parameters) {
  const answer = await fetch(
    `${url}/query?${new URLSearchParams({ where: '1=1', ...parameters })}`,
  );
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
  const body = await answer.json();
  if (body.error !== undefined) throw new Error(`${url}: ${body.error.message}`);
  return body;
}

/** Every polygon of the source; a council with islands has several. */
async function fetchAll({ url, code, label }) {
  const { count } = await ask(url, { returnCountOnly: 'true', f: 'json' });
  const features = [];
  let seen = 0;
  while (seen < count) {
    const page = await ask(url, {
      outFields: `${code},${label}`,
      outSR: '4326',
      // Rounded at the source, so the border two councils share has the same vertices.
      geometryPrecision: '5',
      orderByFields: 'objectid',
      resultOffset: String(seen),
      resultRecordCount: String(PAGE),
      f: 'geojson',
    });
    // A page may be shorter than PAGE; an empty one before the end is a fault.
    if (page.features.length === 0) throw new Error(`read ${seen} shapes, the source has ${count}`);
    seen += page.features.length;
    for (const { properties, geometry } of page.features) {
      const id = properties[code];
      const name = properties[label]?.trim();
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,20}$/u.test(id) || !name) {
        throw new Error(`unexpected council ${JSON.stringify(properties)}`);
      }
      if (geometry === null) continue;
      features.push({ type: 'Feature', properties: { code: id, name }, geometry });
    }
    console.log(`${seen} of ${count} shapes`);
  }
  if (seen !== count) throw new Error(`read ${seen} shapes, the source has ${count}`);
  return features;
}

async function main() {
  const market = process.argv[2];
  const source = SOURCES[market ?? ''];
  if (source === undefined)
    throw new Error('usage: fetch-council-areas.mjs <MARKET>, for example AU');
  const work = mkdtempSync(path.join(tmpdir(), 'council-areas-'));
  try {
    const raw = path.join(work, 'raw.json');
    const simplified = path.join(work, 'simplified.json');
    writeFileSync(
      raw,
      JSON.stringify({ type: 'FeatureCollection', features: await fetchAll(source) }),
    );
    // Fixed arguments, no shell, a pinned version: a manual step whose result is reviewed.
    execFileSync(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      [
        ...['--yes', MAPSHAPER, '-i', raw, 'snap', '-dissolve', 'code', 'copy-fields=name'],
        ...['-simplify', `interval=${SIMPLIFY_METRES}`, 'keep-shapes'],
        ...['-o', simplified, `precision=${PRECISION}`, 'format=geojson'],
      ],
      { stdio: 'inherit' },
    );
    const { features } = JSON.parse(readFileSync(simplified, 'utf8'));
    features.sort((a, b) => (a.properties.code < b.properties.code ? -1 : 1));
    const { name, licence, attribution, url } = source;
    const head = JSON.stringify({
      type: 'FeatureCollection',
      market,
      source: { name, licence, attribution, url },
    }).slice(0, -1);
    // One feature per line: a later edition shows as a readable diff.
    const lines = features.map(({ properties, geometry }) =>
      JSON.stringify({
        type: 'Feature',
        properties: { code: properties.code, name: properties.name },
        geometry,
      }),
    );
    const target = path.join(ROOT, 'config/council-areas', market, 'council-areas.geojson');
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, `${head},"features":[\n${lines.join(',\n')}\n]}\n`);
    console.log(`wrote ${path.relative(ROOT, target)}: ${features.length} councils`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
