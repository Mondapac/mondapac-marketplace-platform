// Reads a Market's bundled postal-area file, config/postal-areas/<MARKET>/postal-areas.geojson
// (ADR-0060 decision 6), and picks the shapes of a ServiceArea's postcode entries. No network.

import { readFileSync } from 'node:fs';
import path from 'node:path';

export const POSTAL_AREA_FILE = 'postal-areas.geojson';

/** The file as { market, source, byCode: Map<postcode, geometry> }. */
export function readPostalAreaFile(directory) {
  const file = path.join(directory, POSTAL_AREA_FILE);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    throw new Error(`${file} is not a GeoJSON FeatureCollection`);
  }
  const folder = path.basename(directory);
  if (data.market !== folder) {
    throw new Error(`${file} declares market "${data.market}"; it must match its folder`);
  }
  const field = data.field;
  const byCode = new Map();
  for (const feature of data.features) {
    const code = feature?.properties?.[field];
    const type = feature?.geometry?.type;
    if (typeof code !== 'string' || (type !== 'Polygon' && type !== 'MultiPolygon')) {
      throw new Error(`${file}: a feature without a "${field}" code or a polygon`);
    }
    if (byCode.has(code)) throw new Error(`${file}: postcode ${code} is listed twice`);
    byCode.set(code, feature.geometry);
  }
  return { market: data.market, source: data.source, byCode };
}

/**
 * The postal-area features of a ServiceArea's postcode entries, sorted by code: an exact postcode
 * ("4500") or a range whose ends have the same length ("4000-4179"), as config/service-areas
 * writes them. A postcode with no postal area (a PO box only number) simply has no shape.
 */
export function postalAreasFor(postal, entries) {
  const parsed = entries.map(parseEntry);
  const wanted = (code) =>
    parsed.some((entry) =>
      entry.exact !== undefined
        ? entry.exact === code
        : /^\d+$/u.test(code) &&
          code.length === entry.length &&
          entry.low <= Number(code) &&
          Number(code) <= entry.high,
    );
  return [...postal.byCode.keys()]
    .filter(wanted)
    .sort()
    .map((code) => ({ code, geometry: postal.byCode.get(code) }));
}

/** The grammar of postcode-entry.ts (parsePostcodeEntry): exact, or a digits range low to high. */
function parseEntry(entry) {
  const value = entry.replace(/\s+/gu, '').toUpperCase();
  const range = /^(\d{1,10})-(\d{1,10})$/u.exec(value);
  if (range !== null) {
    const [, from, to] = range;
    if (from.length !== to.length || Number(from) > Number(to)) {
      throw new Error(`range "${entry}" must have ends of the same length, low to high`);
    }
    return { length: from.length, low: Number(from), high: Number(to) };
  }
  if (!/^[A-Z0-9]{1,10}$/u.test(value)) throw new Error(`unexpected postcode entry "${entry}"`);
  return { exact: value };
}
