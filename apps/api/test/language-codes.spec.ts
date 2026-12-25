import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { SUPPORTED_LANGUAGE_CODES } from '../src/modules/languages';

// Every place that takes a language code takes every code of the registry. `fil` has three letters,
// so a pattern written for two would refuse Filipino on one page only (ADR-0068 decision 1). This
// reads the patterns from the sources: the constants and object fields that name a language or a
// locale, and the CHECKs of the migrations. Two kinds are left out, because they hold no bare code:
// a file header such as `name[en]`, and a full Market locale such as `en-AU`.

const ROOT = path.join(__dirname, '../../..');
const SOURCES = [
  'apps/api/src',
  'apps/web/src',
  'apps/admin/src',
  'apps/seller/src',
  'apps/agent/src',
  'packages/shared-kernel/src',
  'packages/ui/src',
];
/** `const LOCALE = /^…$/u`, `language: /^…$/`, `':language': (value) => /^…$/.test(…)`. */
const PATTERN =
  /\b[A-Za-z_]*(?:locale|language)[A-Za-z_]*'?\s*(?::[^=/\n]*)?[=:]\s*(?:\(\w+\)\s*=>\s*)?\/(\^(?:[^/\\\n]|\\.)+\$)\/([a-z]*)/giu;
const CHECK = /"(?:\w*locale|\w*language)" ~ '(\^[^']+\$)'/gu;

function* files(dir: string, name: RegExp): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'generated') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(full, name);
    else if (name.test(entry.name) && !/\.spec\.tsx?$/u.test(entry.name)) yield full;
  }
}

const found = (dirs: readonly string[], name: RegExp, pattern: RegExp) =>
  dirs
    .flatMap((dir) =>
      [...files(path.join(ROOT, dir), name)].flatMap((file) =>
        [...readFileSync(file, 'utf8').matchAll(pattern)].map((match) => ({
          where: path.relative(ROOT, file),
          source: match[1]!,
          flags: match[2] ?? '',
        })),
      ),
    )
    .filter(({ source }) => !source.includes('\\[\\s*') && !source.endsWith(')?-[A-Z]{2}$'));

const refusals = (patterns: readonly { where: string; source: string; flags: string }[]) =>
  patterns.flatMap(({ where, source, flags }) => {
    const pattern = new RegExp(source, flags);
    return SUPPORTED_LANGUAGE_CODES.filter((code) => !pattern.test(code)).map(
      (code) => `${where} refuses "${code}": ${source}`,
    );
  });

describe('language codes', () => {
  it('are taken by every code pattern of the API, the site and the panels', () => {
    const patterns = found(SOURCES, /\.tsx?$/u, PATTERN);
    // The reader itself must keep finding them.
    expect(patterns.length).toBeGreaterThan(30);
    expect(refusals(patterns)).toEqual([]);
  });

  it('are taken by every CHECK on a language or locale column', () => {
    const migrations = found(['prisma/migrations'], /^migration\.sql$/u, CHECK);
    expect(migrations.length).toBeGreaterThan(8);
    expect(refusals(migrations)).toEqual([]);
  });
});
