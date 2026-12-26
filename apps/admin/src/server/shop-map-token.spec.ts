import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeShopMapToken } from './shop-map-token.ts';

// On a developer's computer the seller map takes the shop's public token; only that value.

const MAP = 'pk.shop-map-token-of-this-test';
let dir = '';
const files = (local: string, base = '') => {
  writeFileSync(join(dir, '.env.local'), local);
  if (base !== '') writeFileSync(join(dir, '.env'), base);
};
const taken = (env: Record<string, string | undefined> = {}) => {
  takeShopMapToken(dir, env);
  return env;
};
const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

beforeEach(() => {
  log.mockClear();
  dir = mkdtempSync(join(tmpdir(), 'shop-'));
});
afterEach(() => rmSync(dir, { recursive: true }));

describe('the shop token of the local seller map', () => {
  it('is taken alone, and never printed', () => {
    files(`MAPBOX_MAP_TOKEN=${MAP}\nOTHER_SECRET=x`);
    expect(taken()).toEqual({ PANEL_MAPBOX_TOKEN: MAP });
    expect(JSON.stringify(log.mock.calls)).not.toContain(MAP);
  });

  it('is read as the shop reads it: the process, .env.local, .env', () => {
    files('OTHER=1', `MAPBOX_MAP_TOKEN=${MAP}`);
    expect(taken()['PANEL_MAPBOX_TOKEN']).toBe(MAP);
    files('MAPBOX_MAP_TOKEN=', `MAPBOX_MAP_TOKEN=${MAP}`);
    expect(taken()).toEqual({});
    expect(taken({ MAPBOX_MAP_TOKEN: 'pk.token-of-the-process' })['PANEL_MAPBOX_TOKEN']).toBe(
      'pk.token-of-the-process',
    );
  });

  it("leaves the panel's own token", () => {
    files(`MAPBOX_MAP_TOKEN=${MAP}`);
    expect(taken({ PANEL_MAPBOX_TOKEN: 'pk.own' })).toEqual({ PANEL_MAPBOX_TOKEN: 'pk.own' });
  });

  it.each([
    ['no file', null],
    ['a secret token', 'MAPBOX_MAP_TOKEN=sk.secret'],
    ['a placeholder', 'MAPBOX_MAP_TOKEN=pk.xxx'],
    ['the search token', `MAPBOX_MAP_TOKEN=${MAP}\nMAPBOX_SEARCH_TOKEN=${MAP}`],
  ])('is not taken from %s', (_name, text) => {
    if (text !== null) files(text);
    expect(taken()).toEqual({});
  });
});
