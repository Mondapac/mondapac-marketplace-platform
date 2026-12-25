import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  declaredPermissionScopes,
  keyLikeStrings,
  sellerOwnerKeys,
} from './declared-permissions.ts';

// Every permission key the seller panel names must be one a seller can hold. The API never puts a
// platform key (or one it does not declare) in a seller's session, so a control that asks for one is
// hidden from every seller, with no error anywhere: Settings > Exclusive perks asked for
// `promotions.promotion.manage` instead of `promotions.own-promotion.manage`, and no seller saw its
// cards. The admin panel has the same guard (apps/admin/test/permission-keys.spec.ts).

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NAMED = /['"]([a-z][a-z0-9-]*\.[a-z0-9-]+\.[a-z0-9-]+)['"]/g;
/** A constant or a list that holds permission keys: `*_PERMISSION`, `view`, `manage`, `anyOf`… */
const CHECKED =
  /(?:_PERMISSIONS?\b[^=;]*=\s*|\.includes\(\s*|\b(?:view|manage|anyOf|allOf|requires|viewKeys):\s*)(\[[^\]]*\]|'[^']*'|"[^"]*")/g;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === '.next') return [];
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.spec\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('seller panel permission keys', () => {
  const scopes = declaredPermissionScopes();
  const files = [...sources(join(APP, 'src')), ...sources(join(APP, 'app'))].map((path) => ({
    name: relative(APP, path),
    text: readFileSync(path, 'utf8'),
  }));

  it('reads both sides', () => {
    expect(scopes.get('promotions.own-promotion.manage')).toBe('seller');
    expect(scopes.get('promotions.promotion.manage')).toBe('platform');
    // identity declares its keys through its own helpers.
    expect(scopes.get('identity.team-member.invite')).toBe('seller');
    expect(scopes.size).toBeGreaterThan(200);
    expect(sellerOwnerKeys().length).toBeGreaterThan(30);
    // A key declared in a form this reader does not know would otherwise be missed in silence.
    expect(keyLikeStrings().filter((key) => !scopes.has(key))).toEqual([]);
  });

  it('names no platform key anywhere', () => {
    const wrong = files.flatMap(({ name, text }) =>
      [...text.matchAll(NAMED)]
        .map((match) => match[1]!)
        .filter((key) => scopes.get(key) === 'platform')
        .map((key) => `${key} (${name})`),
    );
    expect(wrong).toEqual([]);
  });

  it('checks only keys the API declares for a seller', () => {
    const checked = files.flatMap(({ name, text }) =>
      [...text.matchAll(CHECKED)].flatMap((match) =>
        [...match[1]!.matchAll(NAMED)].map((inner) => ({ key: inner[1]!, name })),
      ),
    );
    expect(new Set(checked.map(({ key }) => key)).size).toBeGreaterThan(20);
    expect(
      checked
        .filter(({ key }) => scopes.get(key) !== 'seller')
        .map(({ key, name }) => `${key} (${name})`),
    ).toEqual([]);
  });
});
