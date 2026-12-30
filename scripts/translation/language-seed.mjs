// The texts of the starting languages (config/language-seed/texts; docs/modules/languages/notes.md,
// "Starting languages"): turns the XLSX files of AI drafts, which `drafts.mjs package` writes, into the
// files that the worker loads, and says what a language still misses. It calls no model and reads no database.
//
// Usage (first: pnpm --filter "@mondapac/api^..." build; run it with
// node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON):
//   language-seed.mjs add --language fa <drafts.xlsx> [<more.xlsx> ...]   a later file wins over an earlier one
//   language-seed.mjs missing [--language fa] [--list]                    what has no text for today's English
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SEED = path.join(ROOT, 'config/language-seed');
const REGISTRY = path.join(ROOT, 'apps/api/src/modules/languages/domain/supported-languages.ts');
const PAGE_KEY = /^(?:page|showcase)\./u;

const requireOfApi = createRequire(path.join(ROOT, 'apps/api/package.json'));
const kit = requireOfApi('@mondapac/translation-kit');
const { MANIFEST } = requireOfApi('@mondapac/translation-kit/manifest');

class UsageError extends Error {}

const kindOf = new Map(MANIFEST.keys.map(({ key, kind }) => [key, kind]));
const fingerprints = new Map(MANIFEST.keys.map(({ key, fingerprint }) => [key, fingerprint]));
const textsFile = (language, kind) => path.join(SEED, 'texts', `${language}.${kind}.json`);

/** Every row of a texts file: key or fingerprint, words, source and marks. */
function readTexts(language, kind) {
  const file = textsFile(language, kind);
  const empty = { byEnglish: new Map(), byKey: new Map() };
  if (!existsSync(file)) return empty;
  const { sources, doubts, review } = JSON.parse(readFileSync(file, 'utf8'));
  const reviewed = new Set(review);
  const marks = (id) => ({ doubts: doubts[id] ?? [], review: reviewed.has(id) });
  for (const { model, run, texts, keys } of sources) {
    for (const [fingerprint, text] of Object.entries(texts)) {
      empty.byEnglish.set(fingerprint, { fingerprint, text, model, run, ...marks(fingerprint) });
    }
    for (const [key, [fingerprint, text]] of Object.entries(keys)) {
      empty.byKey.set(key, { fingerprint, text, model, run, ...marks(key) });
    }
  }
  return empty;
}

const sorted = (entries) => Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * Writes the rows (by key) of one language and kind: the words that most keys with the same English share
 * once, by the fingerprint, and the others by their key.
 */
function writeTexts(language, kind, rows) {
  const groups = new Map();
  for (const [key, row] of rows) {
    const group = groups.get(row.fingerprint) ?? [];
    group.push([key, row]);
    groups.set(row.fingerprint, group);
  }
  const sources = new Map();
  const doubts = [];
  const review = [];
  const put = (id, row, place, value) => {
    const name = `${row.model}\n${row.run}`;
    const source = sources.get(name) ?? { model: row.model, run: row.run, texts: [], keys: [] };
    source[place].push([id, value]);
    sources.set(name, source);
    if (row.doubts.length > 0) doubts.push([id, row.doubts]);
    if (row.review) review.push(id);
  };
  for (const [fingerprint, group] of groups) {
    const counts = new Map();
    for (const [, { text }] of group) counts.set(text, (counts.get(text) ?? 0) + 1);
    const common = [...counts].sort((a, b) => b[1] - a[1])[0][0];
    const same = group.filter(([, { text }]) => text === common);
    // Marked when any of the keys is: the words are the same.
    put(
      fingerprint,
      {
        ...same[0][1],
        doubts: [...new Set(same.flatMap(([, row]) => row.doubts))],
        review: same.some(([, row]) => row.review),
      },
      'texts',
      common,
    );
    for (const [key, row] of group) {
      if (row.text !== common) put(key, row, 'keys', [fingerprint, row.text]);
    }
  }
  const file = {
    language,
    kind,
    sources: [...sources.values()]
      .sort((a, b) => (`${a.model}\n${a.run}` < `${b.model}\n${b.run}` ? -1 : 1))
      .map(({ model, run, texts, keys }) => ({
        model,
        run,
        texts: sorted(texts),
        keys: sorted(keys),
      })),
    doubts: sorted(doubts),
    review: review.sort(),
  };
  mkdirSync(path.join(SEED, 'texts'), { recursive: true });
  writeFileSync(textsFile(language, kind), compact(file));
}

/** One text per line: a small diff for a small change, and no indentation in a file of megabytes. */
function compact({ language, kind, sources, doubts, review }) {
  const lines = (object) => {
    const rows = Object.entries(object).map(
      ([id, value]) => `${JSON.stringify(id)}:${JSON.stringify(value)}`,
    );
    return rows.length === 0 ? '{}' : `{\n${rows.join(',\n')}\n}`;
  };
  const parts = sources.map(
    ({ model, run, texts, keys }) =>
      `{"model":${JSON.stringify(model)},"run":${JSON.stringify(run)},\n"texts":${lines(texts)},\n"keys":${lines(keys)}}`,
  );
  return `{"language":${JSON.stringify(language)},"kind":${JSON.stringify(kind)},\n"sources":[${parts.join(',\n')}],\n"doubts":${lines(doubts)},\n"review":${JSON.stringify(review)}}\n`;
}

/** The rows of one file of AI drafts. */
async function readDrafts(file, language) {
  const ExcelJS = requireOfApi('exceljs');
  const { unguardCell } = requireOfApi('@mondapac/platform-import');
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const column = kit.aiDraftColumn(language.englishName);
  for (const sheet of book.worksheets) {
    const header = Array.from({ length: sheet.columnCount }, (_, i) =>
      sheet
        .getRow(1)
        .getCell(i + 1)
        .text.trim(),
    );
    if (!header.includes(column)) continue;
    const cell = (row, name) => {
      const at = header.indexOf(name);
      return at === -1 ? '' : unguardCell(row.getCell(at + 1).text);
    };
    const rows = [];
    sheet.eachRow((row, number) => {
      if (number === 1) return;
      const check = cell(row, 'Check').split(' ').filter(Boolean);
      const unknown = check.filter(
        (code) => ![kit.NO_DOUBT, 'human-only', ...kit.DRAFT_DOUBTS].includes(code),
      );
      if (unknown.length > 0) throw new UsageError(`${file}:${number}: Check says ${unknown[0]}`);
      rows.push([
        cell(row, 'Key'),
        {
          fingerprint: cell(row, 'Fingerprint'),
          text: cell(row, column),
          model: cell(row, 'Model'),
          run: cell(row, 'Run'),
          doubts: check.filter((code) => kit.DRAFT_DOUBTS.includes(code)),
          review: check.includes('human-only') || cell(row, 'Needs human review').trim() === 'yes',
        },
      ]);
    });
    return rows;
  }
  throw new UsageError(`${file}: no sheet with the column "${column}"`);
}

async function registry() {
  const { SUPPORTED_LANGUAGES } = await import(pathToFileURL(REGISTRY).href);
  return SUPPORTED_LANGUAGES.filter(({ code }) => code !== 'en');
}

async function add(code, files) {
  const language = (await registry()).find((entry) => entry.code === code);
  if (language === undefined || files.length === 0) {
    throw new UsageError('add --language <code> <drafts.xlsx> ...');
  }
  const kinds = new Map();
  let old = 0;
  for (const file of files) {
    for (const [key, row] of await readDrafts(file, language)) {
      const kind = kindOf.get(key) ?? (PAGE_KEY.test(key) ? 'page' : null);
      // Pages are published by an admin: only the store knows their English.
      if (kind === null || (kind !== 'page' && fingerprints.get(key) !== row.fingerprint)) {
        old += 1;
        continue;
      }
      const rows = kinds.get(kind) ?? new Map();
      rows.set(key, row);
      kinds.set(kind, rows);
    }
  }
  for (const [kind, added] of kinds) {
    const standing = readTexts(code, kind);
    const rows = new Map();
    if (kind === 'page') {
      // No file of a page names its keys here: a text that stands by its English gets a key of its own.
      const renewed = new Set([...added.values()].map(({ fingerprint }) => fingerprint));
      for (const [fingerprint, row] of standing.byEnglish) {
        if (!renewed.has(fingerprint)) rows.set(`page.text.${fingerprint}`, row);
      }
      for (const [key, row] of standing.byKey) rows.set(key, row);
    } else {
      for (const { key, kind: its, fingerprint } of MANIFEST.keys) {
        if (its !== kind) continue;
        const own = standing.byKey.get(key);
        const row = own?.fingerprint === fingerprint ? own : standing.byEnglish.get(fingerprint);
        if (row !== undefined) rows.set(key, row);
      }
    }
    for (const [key, row] of added) rows.set(key, row);
    writeTexts(code, kind, rows);
    console.log(`${code} ${kind}: ${rows.size} keys, ${added.size} of them from these files`);
  }
  if (old > 0) console.log(`${old} rows left out: their key is gone or its English is another now`);
}

async function missing(code, list) {
  const wanted = JSON.parse(readFileSync(path.join(SEED, 'AU.json'), 'utf8')).languages;
  const KINDS = { site: ['site', 'email'], 'seller-panel': ['seller'], 'admin-panel': ['admin'] };
  let all = 0;
  for (const { language, surfaces } of wanted) {
    if (code !== undefined && language !== code) continue;
    for (const kind of surfaces.flatMap((surface) => KINDS[surface])) {
      const { byEnglish, byKey } = readTexts(language, kind);
      const open = MANIFEST.keys.filter(
        ({ key, kind: its, fingerprint }) =>
          its === kind &&
          byKey.get(key)?.fingerprint !== fingerprint &&
          !byEnglish.has(fingerprint),
      );
      all += open.length;
      console.log(`${language} ${kind}: ${open.length} missing`);
      if (list) for (const { key, english } of open) console.log(`  ${key}\t${english}`);
    }
  }
  return all;
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { language: { type: 'string' }, list: { type: 'boolean' } },
});
try {
  const [command, ...files] = positionals;
  if (command === 'add') await add(values.language, files);
  else if (command === 'missing') await missing(values.language, values.list === true);
  else throw new UsageError('language-seed.mjs add | missing');
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
