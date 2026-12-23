import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// A function exported from a 'use client' module cannot be called from a server component: Next
// answers "Attempted to call X() from the server but X is on the client" and the whole page
// fails (the admin order page did, for every order, with buildOrderSteps from @mondapac/ui). Unit
// tests render in a browser-like environment and never see it, so this reads the sources.

const ROOT = resolve(__dirname, '../../../..');
const USE_CLIENT = /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*['"]use client['"]/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.spec\./.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !path.includes('node_modules') && !path.includes('/.next/'));
}

/** Lower-case functions and constants that a 'use client' file of packages/ui exports. */
function clientFunctions(): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of sources(join(ROOT, 'packages/ui/src'))) {
    const text = readFileSync(file, 'utf8');
    if (!USE_CLIENT.test(text)) continue;
    for (const match of text.matchAll(
      /export (?:async )?(?:function|const) ([a-z][A-Za-z0-9_]*)/g,
    )) {
      found.set(match[1] ?? '', file);
    }
  }
  return found;
}

describe('server components and the constants of the panel', () => {
  // A constant of a 'use client' module is a reference on the server, not its value: a permission
  // key read this way is never held, so a control stays hidden and nothing fails (the Store kind of
  // a mega menu's Add pages dialog did).
  // Reads direct relative imports only, not a constant that another file exports again.
  it('read no constant that lives in a use client module', () => {
    const reads: string[] = [];
    for (const file of sources(join(ROOT, 'apps/admin/app')).concat(
      sources(join(ROOT, 'apps/admin/src')),
    )) {
      const text = readFileSync(file, 'utf8');
      const onServer = /from '(?:next\/headers|next-intl\/server|[^']*\/server\/[^']*)'/.test(text);
      if (!onServer || USE_CLIENT.test(text)) continue;
      for (const [, names = '', path = ''] of text.matchAll(
        /import\s*\{([^}]*)\}\s*from\s*'(\.[^']*)'/g,
      )) {
        const constants = names.split(',').filter((name) => /^\s*[A-Z][A-Z0-9_]+\b/.test(name));
        if (constants.length === 0) continue;
        if (USE_CLIENT.test(readFileSync(resolve(dirname(file), path), 'utf8'))) {
          reads.push(`${file.slice(ROOT.length + 1)} reads ${constants.join().trim()}`);
        }
      }
    }
    expect(reads).toEqual([]);
  });
});

describe('server components and the panel UI package', () => {
  it('call no function that lives in a use client module of @mondapac/ui', () => {
    const client = clientFunctions();
    const calls: string[] = [];
    for (const file of sources(join(ROOT, 'apps/admin/app')).concat(
      sources(join(ROOT, 'apps/admin/src')),
    )) {
      const text = readFileSync(file, 'utf8');
      if (USE_CLIENT.test(text)) continue;
      for (const group of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@mondapac\/ui'/g)) {
        for (const raw of (group[1] ?? '').split(',')) {
          const name =
            raw
              .trim()
              .replace(/^type\s.*/, '')
              .split(' as ')[0] ?? '';
          if (name !== '' && client.has(name) && new RegExp(`\\b${name}\\(`).test(text)) {
            calls.push(`${file.slice(ROOT.length + 1)} calls ${name}()`);
          }
        }
      }
    }
    // A file that only a client component imports may call them; list those here after a look.
    expect(calls.filter((call) => !ALLOWED.has(call))).toEqual([]);
  });
});

const ALLOWED = new Set<string>([
  // Called only from the category import's client components, never from a server component.
  'apps/admin/src/categories/import/export-tree.ts calls flashToast()',
  'apps/admin/src/categories/import/export-tree.ts calls saveFile()',
]);
