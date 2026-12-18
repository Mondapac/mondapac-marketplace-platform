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
  const wanted = (code) =>
    entries.some((entry) => {
      const value = entry.replace(/\s+/gu, '').toUpperCase();
      if (!/^[A-Z0-9]+(-[A-Z0-9]+)?$/u.test(value)) {
        throw new Error(`unexpected postcode entry "${entry}"`);
      }
      const [low, high = low] = value.split('-');
      return code.length === low.length && code >= low && code <= high;
    });
  return [...postal.byCode.keys()]
    .filter(wanted)
    .sort()
    .map((code) => ({ code, geometry: postal.byCode.get(code) }));
}
