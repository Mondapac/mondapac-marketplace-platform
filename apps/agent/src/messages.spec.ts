import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import messages from '../messages/en.json';

// Every literal message key the portal names exists in its catalogue, so a page never shows a
// raw key. Keys built at run time (`error.${...}`) are checked by the flow specs.

const root = new URL('..', import.meta.url).pathname;

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* sources(full);
    else if (/\.tsx?$/.test(name) && !name.includes('.spec.')) yield full;
  }
}

function has(path: string): boolean {
  let node: unknown = messages;
  for (const part of path.split('.')) {
    if (typeof node !== 'object' || node === null || !(part in node)) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string';
}

describe('message catalogue', () => {
  it('holds every literal key the code names', () => {
    const missing: string[] = [];
    for (const file of [...sources(join(root, 'app')), ...sources(join(root, 'src'))]) {
      const text = readFileSync(file, 'utf8');
      const namespaces = [
        ...text.matchAll(/(?:useTranslations|getTranslations)\(\s*'([^']+)'\s*\)/g),
      ].map((m) => m[1]!);
      for (const match of text.matchAll(/\bt\(\s*'([a-z0-9.-]+)'/gi)) {
        const key = match[1]!;
        const ok = has(key) || namespaces.some((namespace) => has(`${namespace}.${key}`));
        if (!ok) missing.push(`${file.slice(root.length)}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
