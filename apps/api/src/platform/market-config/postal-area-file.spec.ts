import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { MarketId } from '@mondapac/shared-kernel';
import { loadPostalAreaFile, POSTAL_AREA_FILE, postalAreasCovered } from './postal-area-file';
import { InvalidServiceAreaConfigError } from './service-area-errors';

const AU = 'AU' as MarketId;
const ZZ = 'ZZ' as MarketId;
const CONFIG = path.resolve(__dirname, '../../../../../config');
const POSTAL_DIR = path.join(CONFIG, 'postal-areas');

const square = (x: number, y: number) => [
  [
    [x, y],
    [x + 1, y],
    [x + 1, y + 1],
    [x, y + 1],
    [x, y],
  ],
];

function fixture(market: string, body: Record<string, unknown>): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'postal-areas-'));
  mkdirSync(path.join(directory, market));
  writeFileSync(path.join(directory, market, POSTAL_AREA_FILE), JSON.stringify(body));
  return directory;
}

const zzFile = (features: unknown[], market = 'ZZ') => ({
  type: 'FeatureCollection',
  market,
  field: 'code',
  source: { name: 'Test shapes', licence: 'CC0', attribution: 'Test' },
  features,
});

const feature = (code: string, x: number) => ({
  type: 'Feature',
  properties: { code },
  geometry: { type: 'Polygon', coordinates: square(x, 0) },
});

describe('loadPostalAreaFile', () => {
  it('reads a second Market with its own field name and postcode lengths', () => {
    const directory = fixture(
      'ZZ',
      zzFile([feature('10001', 0), feature('10002', 1), feature('20001', 2), feature('A1', 3)]),
    );
    const file = loadPostalAreaFile(directory, ZZ)!;
    expect(file.source.licence).toBe('CC0');
    expect(postalAreasCovered(file, ['10001-10002', 'a1'])).toEqual(['10001', '10002', 'A1']);
    expect(postalAreasCovered(file, ['1000-1999'])).toEqual([]);
  });

  it('answers undefined for a Market without a file', () => {
    expect(loadPostalAreaFile(fixture('ZZ', zzFile([feature('1', 0)])), AU)).toBeUndefined();
  });

  it('refuses a file of another Market, a postcode twice and an open ring', () => {
    expect(() => loadPostalAreaFile(fixture('ZZ', zzFile([feature('1', 0)], 'AU')), ZZ)).toThrow(
      InvalidServiceAreaConfigError,
    );
    expect(() =>
      loadPostalAreaFile(fixture('ZZ', zzFile([feature('1', 0), feature('1', 1)])), ZZ),
    ).toThrow(/listed twice/u);
    const open = feature('1', 0);
    open.geometry.coordinates[0]!.pop();
    expect(() => loadPostalAreaFile(fixture('ZZ', zzFile([open])), ZZ)).toThrow(/first point/u);
    const empty = feature('1', 0);
    empty.geometry.coordinates[0] = [];
    expect(() => loadPostalAreaFile(fixture('ZZ', zzFile([empty])), ZZ)).toThrow(
      InvalidServiceAreaConfigError,
    );
  });
});

describe('bundled AU file (ADR-0060 decision 6)', () => {
  const file = loadPostalAreaFile(POSTAL_DIR, AU)!;

  it('holds every spatial ABS 2021 postal area once, with its CC BY credit', () => {
    expect(file.byPostcode.size).toBe(2641);
    for (const code of file.byPostcode.keys()) expect(code).toMatch(/^\d{4}$/u);
    expect(file.source.licence).toBe('CC BY 4.0');
    expect(file.source.attribution).toMatch(/Australian Bureau of Statistics.*simplified/u);
  });

  it('covers the postcodes of every configured AU service area', () => {
    const config = JSON.parse(readFileSync(path.join(CONFIG, 'service-areas/AU.json'), 'utf8')) as {
      areas: { code: string; postcodes: string[] }[];
    };
    for (const area of config.areas) {
      expect(postalAreasCovered(file, area.postcodes).length).toBeGreaterThan(0);
    }
    expect(postalAreasCovered(file, ['4000'])).toEqual(['4000']);
    // The same 128 postal areas config/service-area-boundaries/AU.json was built from.
    const brisbane = config.areas.find((area) => area.code === 'greater-brisbane')!;
    expect(postalAreasCovered(file, brisbane.postcodes)).toHaveLength(128);
  });

  it('stays small enough to keep in the repository', () => {
    const bytes = statSync(path.join(POSTAL_DIR, 'AU', POSTAL_AREA_FILE)).size;
    expect(bytes).toBeLessThan(16 * 1024 * 1024);
  });
});
