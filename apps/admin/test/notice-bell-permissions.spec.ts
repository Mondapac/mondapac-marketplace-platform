import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NOTICES_PERMISSIONS } from '../src/notifications/types.ts';

// The bell is shown to an admin who holds the permission behind at least one kind of notice. The API
// decides that permission for each kind; a key that is missing in the panel's list hides the bell from
// an admin who holds only that one, with no error anywhere. Both sides are read as text (the panel
// never imports API code): the keys named in ADMIN_KIND_ACCESS and the declarations around it.

const MODULES = resolve(dirname(fileURLToPath(import.meta.url)), '../../api/src/modules');

/** The key of every permission constant: `export const NAME = definePermission('module', { key: '…' `. */
function keysByConstant(): Map<string, string> {
  const keys = new Map<string, string>();
  for (const module of readdirSync(MODULES)) {
    const file = join(MODULES, module, 'contracts', 'permissions.ts');
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    for (const [, name, key] of text.matchAll(
      /export const ([A-Z][A-Z0-9_]*)\s*=\s*definePermission\([^;]*?\bkey:\s*'([^']+)'/g,
    ))
      keys.set(name!, key!);
  }
  return keys;
}

describe('the bell of the admin panel', () => {
  it('knows the permission of every kind of notice the API can show an admin', () => {
    const flow = readFileSync(
      join(MODULES, 'notifications/application/in-app-notice-flow.ts'),
      'utf8',
    );
    const from = flow.indexOf('const ADMIN_REVIEW_QUEUE_ACCESS');
    const table = flow.indexOf('const ADMIN_KIND_ACCESS');
    const to = flow.indexOf('\n};', table);
    expect(from).toBeGreaterThan(0);
    expect(table).toBeGreaterThan(from);
    expect(to).toBeGreaterThan(table);
    const constants = [...flow.slice(from, to).matchAll(/\b([A-Z][A-Z0-9_]*)\.key\b/g)];
    const known = keysByConstant();
    const needed = constants.map(([, name]) => known.get(name!) ?? `unknown: ${name}`);
    expect([...NOTICES_PERMISSIONS].sort()).toEqual([...new Set(needed)].sort());
  });

  it('has words of its own for every kind of notice the API can show an admin', () => {
    const domain = readFileSync(join(MODULES, 'notifications/domain/in-app-notice.ts'), 'utf8');
    const kinds = [...domain.matchAll(/export const ADMIN_[A-Z0-9_]+ =\s*'(admin\.[a-z0-9-]+)'/g)];
    expect(kinds.length).toBeGreaterThan(20);
    const types = readFileSync(join(MODULES, '../../../admin/src/notifications/types.ts'), 'utf8');
    expect(kinds.map(([, kind]) => kind!).filter((kind) => !types.includes(`'${kind}'`))).toEqual(
      [],
    );
  });
});
