import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { loadMarketMapFile } from '../src/platform/market-config/market-map-file';
import { loadPostalAreaFile } from '../src/platform/market-config/postal-area-file';
import { regionOfPostcode } from '../src/platform/market-config/postcode-regions';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, testMarketId } from './support/test-config';

// The light map files of the seller map (ADR-0074 decision 4): scripts/market-map/
// build-market-map.mjs and the index the API reads. That the committed files of the real Markets
// are current is checked by `pnpm boundaries` (`--check`); here: what they say is right, and what
// the script does with shapes made for the purpose.

const REPO_ROOT = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(REPO_ROOT, 'scripts/market-map/build-market-map.mjs');
const ROOTS: Record<string, string> = {
  AU: path.join(REPO_ROOT, 'config'),
  ZZ: path.join(REPO_ROOT, 'test/fixtures'),
};
const ZZ = testMarketId('ZZ');

type Point = [number, number];
interface Feature {
  properties: { postcode?: string; region?: string; box?: number[] };
  geometry: { type: string; coordinates: Point[][] | Point[][][] };
}
const features = (file: string) =>
  (JSON.parse(readFileSync(file, 'utf8')) as { features: Feature[] }).features;

function run(...args: string[]) {
  const { status, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status, stderr };
}

const box = (west: number, south: number, east: number, north: number): Point[] => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south],
];

/** A configuration folder of ZZ with these postcodes and councils, and an empty public folder. */
function workspace(
  postcodes: Record<string, Point[][]>,
  options: {
    councils?: Record<string, Point[][] | null>;
    regions?: unknown;
    notice?: boolean;
    source?: object;
  } = {},
) {
  const root = mkdtempSync(path.join(tmpdir(), 'market-map-'));
  const source = { name: 'Test', licence: 'CC0', attribution: 'Test' };
  const write = (file: string, body: unknown) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), JSON.stringify(body));
  };
  const collection = (list: unknown[]) => ({ market: 'ZZ', source, features: list });
  const polygon = (properties: object, coordinates: Point[][] | null) => ({
    type: 'Feature',
    properties,
    geometry: coordinates === null ? null : { type: 'Polygon', coordinates },
  });
  write('config/markets/ZZ.json', { shipping: { postcodeRegions: options.regions } });
  write('config/postal-areas/ZZ/postal-areas.geojson', {
    type: 'FeatureCollection',
    field: 'poa',
    ...collection(Object.entries(postcodes).map(([poa, rings]) => polygon({ poa }, rings))),
  });
  if (options.councils !== undefined) {
    write('config/council-areas/ZZ/council-areas.geojson', {
      ...collection(
        Object.entries(options.councils).map(([code, rings]) =>
          polygon({ code, name: `Council ${code}` }, rings),
        ),
      ),
      source: options.source ?? source,
    });
    if (options.notice !== false) write('config/council-areas/ZZ/NOTICE.md', 'Test');
  }
  const config = path.join(root, 'config');
  const args = ['--config', config, '--public', path.join(root, 'public')];
  return {
    config,
    build: () => run('ZZ', ...args),
    check: () => run('--check', ...args),
    index: () => loadMarketMapFile(path.join(config, 'market-map'), ZZ)!,
    map: (name: string) => path.join(root, 'public/market-map/ZZ', name),
    write,
    remove: (file: string) => rmSync(path.join(root, file), { recursive: true }),
  };
}

const REGIONS = { ZA: [['1000000', '1999999']], ZB: [['2000000', '2999999']] };

describe.each(TEST_MARKET_IDS)('the committed map index of market %s', (code) => {
  const root = ROOTS[code]!;
  const map = loadMarketMapFile(path.join(root, 'market-map'), code)!;

  it('holds every postcode with a shape, in the region of the postcode table', () => {
    const table = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, [code]).get(code)!.shipping
      ?.postcodeRegions;
    const postal = loadPostalAreaFile(path.join(root, 'postal-areas'), code)!;
    expect([...map.postcodes.keys()].sort()).toEqual([...postal.byPostcode.keys()].sort());
    for (const [postcode, { region }] of map.postcodes) {
      expect([postcode, region]).toEqual([postcode, regionOfPostcode(table, postcode)]);
    }
  });
});

it('draws each postcode of Australia in exactly one region file', () => {
  const folder = path.join(REPO_ROOT, 'apps/admin/public/market-map/AU');
  const regions = features(path.join(folder, 'outline.json')).map((f) => f.properties.region!);
  const drawn = regions.flatMap((region) =>
    features(path.join(folder, `${region}.json`)).map((f) => f.properties.postcode!),
  );
  const index = loadMarketMapFile(path.join(ROOTS['AU']!, 'market-map'), testMarketId('AU'))!;
  expect(drawn.sort()).toEqual([...index.postcodes.keys()].sort());
});

it('knows the councils of Australia, and that Canberra has none', () => {
  const { councils, postcodes } = loadMarketMapFile(
    path.join(ROOTS['AU']!, 'market-map'),
    testMarketId('AU'),
  )!;
  const nameOf = (postcode: string) => councils.get(postcodes.get(postcode)!.council ?? '');
  expect(['4000', '4207', '4305', '3000', '2620'].map(nameOf)).toEqual([
    'Brisbane City',
    'Logan City',
    'Ipswich City',
    'Melbourne City',
    'Queanbeyan-Palerang Regional Council',
  ]);
  expect(['2600', '2612', '2900'].map(nameOf)).toEqual([undefined, undefined, undefined]);
});

describe('scripts/market-map/build-market-map.mjs', () => {
  it('keeps the test Market index current', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'market-map-zz-'));
    for (const folder of ['markets', 'postal-areas', 'council-areas']) {
      cpSync(path.join(ROOTS['ZZ']!, folder), path.join(root, folder), { recursive: true });
    }
    const built = run('ZZ', '--config', root, '--public', path.join(root, 'public'));
    expect(built).toEqual({ status: 0, stderr: '' });
    expect(readFileSync(path.join(root, 'market-map/ZZ.json'), 'utf8')).toBe(
      readFileSync(path.join(ROOTS['ZZ']!, 'market-map/ZZ.json'), 'utf8'),
    );
  });

  it('gives neighbours of two regions one and the same simplified border', () => {
    // A border with small teeth that the simplification removes, listed once in each direction.
    const teeth: Point[] = Array.from({ length: 41 }, (_, i) => [
      Number((10 + (i % 2) * 0.001).toFixed(4)),
      Number((i * 0.05).toFixed(4)),
    ]);
    const site = workspace(
      {
        '1000001': [[...teeth, [8, 2], [8, 0], teeth[0]!]],
        '2000001': [[...[...teeth].reverse(), [12, 0], [12, 2], teeth[40]!]],
      },
      { regions: REGIONS },
    );
    expect(site.build()).toEqual({ status: 0, stderr: '' });
    const border = (name: string) =>
      (features(site.map(name))[0]!.geometry.coordinates as Point[][])[0]!
        .filter(([x]) => x > 9 && x < 11)
        .map(String);
    const west = new Set(border('ZA.json'));
    expect(west.size).toBeLessThan(10);
    expect(new Set(border('ZB.json'))).toEqual(west);
    expect(features(site.map('outline.json')).map(({ properties }) => properties)).toEqual([
      { region: 'ZA', box: [8, 0, 10, 2] },
      { region: 'ZB', box: [10, 0, 12, 2] },
    ]);
  });

  it('cuts an enclave and the hole around it alike', () => {
    // A circle: no point of it is a corner of three shapes, and most of its points go.
    const circle: Point[] = Array.from({ length: 180 }, (_, i) => [
      Number((5 + Math.cos((i * Math.PI) / 90)).toFixed(4)),
      Number((5 + Math.sin((i * Math.PI) / 90)).toFixed(4)),
    ]);
    const site = workspace(
      {
        '1000001': [box(0, 0, 10, 10), [...circle, circle[0]!].reverse()],
        // The same ring, listed the other way round and from another point.
        '2000001': [[...circle.slice(70), ...circle.slice(0, 71)]],
      },
      { regions: REGIONS },
    );
    expect(site.build()).toEqual({ status: 0, stderr: '' });
    const rings = (name: string) =>
      (features(site.map(name))[0]!.geometry.coordinates as Point[][]).map((ring) =>
        ring.map(String).sort(),
      );
    const [, hole] = rings('ZA.json');
    const [enclave] = rings('ZB.json');
    expect(hole!.length).toBeLessThan(100);
    expect(enclave).toEqual(hole);
  });

  it('keeps a postcode too thin for the simplification as it is', () => {
    const sliver: Point[] = [
      [0, 0],
      [1, 0.0001],
      [2, 0],
      [1, -0.0001],
      [0, 0],
    ];
    const site = workspace({ '1000001': [sliver] }, { regions: REGIONS });
    expect(site.build()).toEqual({ status: 0, stderr: '' });
    const [ring] = features(site.map('ZA.json'))[0]!.geometry.coordinates as Point[][];
    expect(ring!.map(String).sort()).toEqual(sliver.map(String).sort());
  });

  it('leaves small islands out of the outline only', () => {
    const site = workspace(
      { '1000001': [box(0, 0, 2, 2)], '1000002': [box(5, 0, 5.05, 0.05)] },
      { regions: REGIONS },
    );
    expect(site.build().status).toBe(0);
    expect(features(site.map('ZA.json'))).toHaveLength(2);
    const [outline] = features(site.map('outline.json'));
    expect(outline!.geometry.type).toBe('Polygon');
    // The box still says that the file reaches the island.
    expect(outline!.properties.box).toEqual([0, 0, 5.05, 2]);
  });

  it('refuses a region on both sides of the 180° meridian', () => {
    const site = workspace(
      { '1000001': [box(170, -45, 175, -40)], '1000002': [box(-177, -45, -176, -44)] },
      { regions: REGIONS },
    );
    expect(site.build().stderr).toContain('region ZA crosses the 180° meridian');
  });

  it('puts the point of a postcode that surrounds another inside its own shape', () => {
    const site = workspace(
      {
        '1000001': [box(0, 0, 9, 9), box(3, 3, 7, 6).reverse()],
        '1000002': [box(3, 3, 7, 6)],
      },
      { regions: REGIONS },
    );
    expect(site.build().status).toBe(0);
    const [x, y] = site.index().postcodes.get('1000001')!.centre;
    expect(x > 0 && x < 9 && y > 0 && y < 9).toBe(true);
    expect(x > 3 && x < 7 && y > 3 && y < 6).toBe(false);
    expect(site.index().postcodes.get('1000002')!.centre).toEqual([5, 4.5]);
  });

  it('gives a postcode to the council with the largest share, and to none outside them all', () => {
    const site = workspace(
      {
        '1000001': [box(0, 0, 10, 1)],
        '1000002': [box(10, 0, 20, 1)],
        '1000003': [box(50, 0, 51, 1)],
      },
      {
        regions: REGIONS,
        councils: { a: [box(0, 0, 14, 1)], b: [box(14, 0, 20, 1)], far: [box(80, 0, 81, 1)] },
      },
    );
    expect(site.build().status).toBe(0);
    const councils = [...site.index().postcodes.values()].map(({ council }) => council);
    expect(councils).toEqual(['a', 'b', null]);
    // Only councils that hold a postcode are listed.
    expect(Object.fromEntries(site.index().councils)).toEqual({ a: 'Council a', b: 'Council b' });
  });

  it('gives no council to a postcode that is mostly outside them all', () => {
    const site = workspace(
      {
        '1000001': [box(0, 0, 10, 1)],
        '1000002': [box(20, 0, 30, 1)],
        '1000003': [box(40, 0, 44, 1)],
      },
      {
        regions: REGIONS,
        councils: {
          // Touches the first; the second is more than half covered, by two of them together.
          a: [box(9.9, 0, 12, 1)],
          b: [box(20, 0, 23, 1)],
          'c_-1': [box(23, 0, 27, 1)],
          // Exactly half of the third.
          d: [box(40, 0, 42, 1)],
        },
      },
    );
    expect(site.build().status).toBe(0);
    const councils = [...site.index().postcodes.values()].map(({ council }) => council);
    expect(councils).toEqual([null, 'c_-1', null]);
  });

  it('takes the hole of a council off its share', () => {
    const site = workspace(
      { '1000001': [box(0, 0, 10, 10)] },
      {
        regions: REGIONS,
        councils: {
          // Reaches over the whole postcode, but leaves the larger part of it to the town inside.
          ring: [box(-1, -1, 11, 11), box(1, 1, 9, 9).reverse()],
          town: [box(1, 1, 9, 9)],
        },
      },
    );
    expect(site.build().status).toBe(0);
    expect(site.index().postcodes.get('1000001')!.council).toBe('town');
  });

  it('refuses a council file without a licence, a NOTICE or a shape', () => {
    const area = { a: [box(0, 0, 1, 1)] };
    const errorOf = (options: Parameters<typeof workspace>[1]) =>
      workspace(
        { '1000001': [box(0, 0, 1, 1)] },
        { regions: REGIONS, councils: area, ...options },
      ).build().stderr;
    expect(errorOf({ source: { name: 'Test', attribution: 'Test' } })).toContain('a licence');
    expect(errorOf({ notice: false })).toContain('NOTICE.md is missing');
    expect(errorOf({ councils: { a: null } })).toContain('council a (Council a) has no shape');
  });

  it('makes one file for a Market without regions', () => {
    const site = workspace({ '10001': [box(0, 0, 1, 1)] });
    expect(site.build().status).toBe(0);
    expect(features(site.map('all.json'))[0]!.properties).toEqual({ postcode: '10001' });
    expect(site.index().postcodes.get('10001')!.region).toBeNull();
  });

  it('refuses a postcode in no region', () => {
    const site = workspace({ '9000001': [box(0, 0, 1, 1)] }, { regions: REGIONS });
    const { status, stderr } = site.build();
    expect(status).toBe(1);
    expect(stderr).toContain('no region for 9000001');
  });

  it('--check passes on fresh files and fails on a changed, missing or extra one', () => {
    const site = workspace({ '1000001': [box(0, 0, 1, 1)] }, { regions: REGIONS });
    expect(site.check().status).toBe(1);
    expect(site.build().status).toBe(0);
    expect(site.check()).toEqual({ status: 0, stderr: '' });

    writeFileSync(site.map('ZB.json'), '{}');
    expect(site.check().stderr).toContain('ZB.json');
    expect(site.build().status).toBe(0);
    expect(site.check().status).toBe(0);

    writeFileSync(site.map('ZA.json'), readFileSync(site.map('ZA.json'), 'utf8') + ' ');
    expect(site.check().stderr).toContain('ZA.json');
  });

  it('--check fails after a change of the regions or the councils, and for a Market without shapes', () => {
    const councils = { a: [box(0, 0, 1, 1)] };
    const site = workspace({ '1000001': [box(0, 0, 1, 1)] }, { regions: REGIONS, councils });
    expect(site.build().status).toBe(0);
    expect(site.check().status).toBe(0);

    const swapped = { ZB: REGIONS.ZA, ZA: REGIONS.ZB };
    site.write('config/markets/ZZ.json', { shipping: { postcodeRegions: swapped } });
    expect(site.check().stderr).toContain('config/market-map/ZZ.json');
    expect(site.build().status).toBe(0);

    site.remove('config/council-areas/ZZ');
    expect(site.check().stderr).toContain('config/market-map/ZZ.json');
    expect(site.build().status).toBe(0);
    expect(site.check().status).toBe(0);

    site.remove('config/postal-areas/ZZ');
    expect(site.check().stderr).toContain('config/market-map/ZZ.json');
  });
});

describe('loadMarketMapFile', () => {
  const valid = {
    market: 'ZZ',
    sources: { postalAreas: { name: 'Test', licence: 'CC0', attribution: 'Test' } },
    councils: { a: 'Council a' },
    postcodes: { '1000001': { region: 'ZA', centre: [1, 2], council: 'a' } },
  };
  const load = (body: unknown) => {
    const directory = mkdtempSync(path.join(tmpdir(), 'market-map-file-'));
    writeFileSync(path.join(directory, 'ZZ.json'), JSON.stringify(body));
    return loadMarketMapFile(directory, ZZ);
  };

  it('answers undefined for a Market without a file', () => {
    expect(loadMarketMapFile(mkdtempSync(path.join(tmpdir(), 'none-')), ZZ)).toBeUndefined();
  });

  it('refuses another Market, a point off the globe and a council that is not listed', () => {
    expect(load(valid)?.postcodes.size).toBe(1);
    expect(() => load({ ...valid, market: 'QQ' })).toThrow('must match its file name');
    const postcode = valid.postcodes['1000001'];
    expect(() =>
      load({
        ...valid,
        sources: { postalAreas: { ...valid.sources.postalAreas, url: 'javascript:alert(1)' } },
      }),
    ).toThrow('is invalid');
    for (const change of [{ centre: [200, 2] }, { council: 'b' }, { region: 'zed' }]) {
      expect(() =>
        load({ ...valid, postcodes: { '1000001': { ...postcode, ...change } } }),
      ).toThrow('is invalid');
    }
  });
});
