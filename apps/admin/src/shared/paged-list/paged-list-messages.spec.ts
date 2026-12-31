import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Every list drawn by `PagedSuperList` reads its own words from the namespace named by its
 * config (`ns`). A word the kit asks for and the namespace lacks shows as MISSING_MESSAGE in the
 * console and a raw key on screen (the CMS Showcases list lost its `title` that way). This test
 * reads the kit's own source for the keys it asks for and checks every list of the admin and the
 * seller panel, so a new kit word or a new list cannot go out without the other.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../../../..');
const KIT = join(root, 'packages/ui/src/paged-list/paged-super-list.tsx');

/** Words asked only when the list has the matching feature or when a fallback exists. */
const OPTIONAL = new Set(['intro', 'empty.body', 'search.invalid', 'quick.label', 'narrow-capped']);
/** Words of a list whose route stops counting (`totalCapped`). */
const CAPPED_LISTS = ['activity-log.list'];
const CAPPED = [
  ...['match-capped', 'range-capped', 'narrow-capped'],
  ...['selection.all-capped', 'selection.select-all-capped'],
];
const EXPORT_WORDS = /^(export\.|bulk\.export$)/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.spec\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The fixed words the kit asks its list namespace for (`t('…')` and `t.has('…')` are excluded). */
function kitWords(): string[] {
  const source = readFileSync(KIT, 'utf8');
  const found = new Set<string>();
  for (const match of source.matchAll(/(?<![\w.])t\('([^']+)'/g)) {
    if (match[1] !== undefined) found.add(match[1]);
  }
  return [...found].filter((word) => !OPTIONAL.has(word)).sort();
}

interface ListNamespace {
  readonly file: string;
  readonly ns: string;
  readonly exports: boolean;
  /** The list exports its ticked rows (`exportSelected`), and says so in the dialog. */
  readonly exportsTicked: boolean;
}

function listNamespaces(app: 'admin' | 'seller'): ListNamespace[] {
  const found: ListNamespace[] = [];
  for (const file of sourceFiles(join(root, 'apps', app, 'src'))) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes('PagedListConfig<') && !/listNs\s*:/.test(text)) continue;
    const namespaces = new Set<string>();
    // A record's history names the Timeline's words as `ns` and the list's as `listNs`.
    const word = /\blistNs\s*:/.test(text) ? 'listNs' : 'ns';
    for (const match of text.matchAll(new RegExp(`\\b${word}\\s*:\\s*'([a-z][\\w.-]*)'`, 'g'))) {
      if (match[1] !== undefined) namespaces.add(match[1]);
    }
    // A file with a shared builder (`ns: `${kind.ns}.list``) names each kind's base namespace.
    if (/ns:\s*`\$\{[\w.]+\}\.list`/.test(text)) {
      for (const match of text.matchAll(/\bns\s*:\s*'([a-z][\w.-]*)'/g)) {
        if (match[1] !== undefined) namespaces.add(`${match[1]}.list`);
      }
    }
    // A shared builder takes its namespace from a variable (`ns: listNs`); the files that call it
    // name the literal as `listNs: '…'`, so those are found above. Anywhere else a list must name
    // its namespace as a literal, or this test could not see it.
    const variable = /\bns:\s*[a-zA-Z_]/.test(text);
    if (!variable) {
      expect(
        namespaces.size,
        `${relative(root, file)}: a list's namespace must be a string literal`,
      ).toBeGreaterThan(0);
    }
    const exports = /exportEndpoint\s*:/.test(text);
    const exportsTicked = /exportSelected\s*:/.test(text);
    for (const ns of namespaces) {
      // `catalog.suggestions` itself is not a list namespace when its `.list` form is also named.
      if (namespaces.has(`${ns}.list`)) continue;
      found.push({ file: relative(root, file), ns, exports, exportsTicked });
    }
  }
  return found;
}

function lookup(messages: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (node, key) =>
        typeof node === 'object' && node !== null
          ? (node as Record<string, unknown>)[key]
          : undefined,
      messages,
    );
}

it.each(CAPPED_LISTS)('namespace %s says "more than" where its route stops counting', (ns) => {
  const messages: unknown = JSON.parse(
    readFileSync(join(root, 'apps/admin/messages/en.json'), 'utf8'),
  );
  expect(CAPPED.filter((word) => typeof lookup(lookup(messages, ns), word) !== 'string')).toEqual(
    [],
  );
});

describe.each(['admin', 'seller'] as const)('paged super list words, %s panel', (app) => {
  const messages: unknown = JSON.parse(
    readFileSync(join(root, 'apps', app, 'messages/en.json'), 'utf8'),
  );
  const lists = listNamespaces(app);
  const words = kitWords();

  it('finds the lists and the kit words', () => {
    expect(words).toContain('title');
    expect(words).toContain('no-access');
    // A regex that stops matching must not pass quietly: today there are 25 and 2 list namespaces.
    expect(lists.length).toBeGreaterThanOrEqual(app === 'admin' ? 25 : 2);
    expect(words.length).toBeGreaterThanOrEqual(30);
  });

  it.each(lists.map((list) => [list.ns, list] as const))(
    'namespace %s holds every word the kit asks for',
    (_ns, list) => {
      const node = lookup(messages, list.ns);
      expect(
        node,
        `${list.file}: namespace ${list.ns} is missing from messages/en.json`,
      ).toBeTypeOf('object');
      const missing = words
        .filter((word) => list.exports || !EXPORT_WORDS.test(word))
        .filter((word) => list.exportsTicked || word !== 'export.body-selected')
        .filter((word) => typeof lookup(node, word) !== 'string');
      expect(missing, `${list.file}: ${list.ns} lacks these words`).toEqual([]);
    },
  );
});
