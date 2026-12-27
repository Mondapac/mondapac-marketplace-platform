import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { takeShopSearchToken } from './shop-search-token';

const FIRST = `pk.${'stand-in-one.'.repeat(3)}`;
const SECOND = `pk.${'stand-in-two.'.repeat(3)}`;

describe('takeShopSearchToken', () => {
  let dir: string;
  let printed: jest.SpyInstance;
  const write = (file: string, text: string) => writeFileSync(path.join(dir, file), text);
  const taken = (env: NodeJS.ProcessEnv = {}) => {
    const all = { NODE_ENV: 'development', ...env };
    takeShopSearchToken(dir, all);
    return (all as NodeJS.ProcessEnv).MAPBOX_SEARCH_TOKEN;
  };

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'mondapac-shop-'));
    printed = jest.spyOn(console, 'log').mockImplementation();
  });
  afterEach(() => {
    printed.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  });

  it('takes the token of the site, its local file first, and never prints it', () => {
    write('.env', `MAPBOX_SEARCH_TOKEN=${SECOND}\n`);
    expect(taken()).toBe(SECOND);
    write('.env.local', `MAPBOX_SEARCH_TOKEN=${FIRST}\n`);
    expect(taken()).toBe(FIRST);
    expect(JSON.stringify(printed.mock.calls)).not.toContain('stand-in');
  });

  it('takes nothing outside development, over a variable that is set, or that is no token', () => {
    expect(taken()).toBeUndefined();
    write('.env.local', `MAPBOX_SEARCH_TOKEN=${FIRST}\n`);
    expect(taken({ NODE_ENV: 'production' })).toBeUndefined();
    expect(taken({ NODE_ENV: 'test' })).toBeUndefined();
    expect(taken({ MAPBOX_SEARCH_TOKEN: '' })).toBe('');
    write('.env.local', 'MAPBOX_SEARCH_TOKEN=\n');
    expect(taken()).toBeUndefined();
  });
});
