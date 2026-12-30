// Machine drafts of the platform's own texts (ADR-0068 decision 5; docs/modules/languages/drafts.md):
// cuts the English of one language and one place into parts for a machine translator that works
// OUTSIDE the product, checks what it wrote, asks for a second reading, and writes the XLSX files the
// admin imports as AI drafts. This script calls no model and reads no database. Its sources are the key
// manifest of the release, which holds the fixed texts of the code and no seller or customer data, and
// for the published pages (kind `page`) the translator's file that the admin panel makes.
//
// Usage (first: pnpm --filter "@mondapac/api^..." build; run it with
// node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON):
//   drafts.mjs prepare --dir <folder> --language fa --kind site [--area cart]
//   drafts.mjs prepare --dir <folder> --language fa --kind page --pages <translator file.xlsx>
//   drafts.mjs check   --dir <folder>
//   drafts.mjs compare --dir <folder>
//   drafts.mjs package --dir <folder> --model <name> --run <name>
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const GLOSSARY = path.join(ROOT, 'packages/translation-kit/glossary');
const REGISTRY = path.join(ROOT, 'apps/api/src/modules/languages/domain/supported-languages.ts');
/** English words in one part: small enough for one careful answer. */
const PART_WORDS = 3000;
/** The most rows one import file may hold (IMPORT_LIMITS). */
const FILE_ROWS = 5000;

const requireOfApi = createRequire(path.join(ROOT, 'apps/api/package.json'));

class UsageError extends Error {}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new UsageError(`${file}: ${error.message}`);
  }
};
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 1)}\n`);

/** The JSON files of a folder that others fill, merged; a text answered in two files is a mistake. */
function readFolder(folder) {
  const all = new Map();
  if (!existsSync(folder)) return all;
  for (const name of readdirSync(folder).sort()) {
    if (!name.endsWith('.json')) continue;
    for (const [id, value] of Object.entries(readJson(path.join(folder, name)))) {
      if (all.has(id)) throw new UsageError(`${name}: ${id} is in another file of ${folder} too`);
      all.set(id, value);
    }
  }
  return all;
}

function writeParts(folder, parts) {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  parts.forEach((part, index) =>
    writeJson(path.join(folder, `${String(index + 1).padStart(3, '0')}.json`), part),
  );
}

async function loadLanguage(code) {
  const { SUPPORTED_LANGUAGES } = await import(pathToFileURL(REGISTRY).href);
  const language = SUPPORTED_LANGUAGES.find((entry) => entry.code === code && code !== 'en');
  if (language === undefined) throw new UsageError(`--language ${code}: not a supported language`);
  const glossary = {
    ...readJson(path.join(GLOSSARY, 'terms.json')),
    entries: readJson(path.join(GLOSSARY, `${code}.json`)),
  };
  return { language, glossary };
}

/** The rows of a translator's file as texts; the sheet is the first one with its columns. */
async function readPages(file) {
  const kit = requireOfApi('@mondapac/translation-kit');
  const ExcelJS = requireOfApi('exceljs');
  const { unguardCell } = requireOfApi('@mondapac/platform-import');
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.readFile(file);
  } catch (error) {
    throw new UsageError(`--pages ${file}: ${error.message}`);
  }
  const sheets = book.worksheets.map((sheet) => {
    const rows = [];
    sheet.eachRow({ includeEmpty: true }, (row) => {
      rows.push(
        Array.from({ length: row.cellCount }, (_, i) => unguardCell(row.getCell(i + 1).text)),
      );
    });
    return rows;
  });
  const rows = sheets.find(([header = []]) =>
    kit.PAGE_FILE_COLUMNS.every((name) => header.includes(name)),
  );
  if (rows === undefined) throw new UsageError(`--pages ${file}: no translator's file`);
  try {
    return kit.pageTextsOf(rows);
  } catch (error) {
    if (error instanceof kit.PageFileError) throw new UsageError(`--pages: ${error.message}`);
    throw error;
  }
}

/** Where `prepare` keeps the translator's file, so that every later command reads the same pages. */
const pagesFile = (dir) => path.join(dir, 'pages.xlsx');

/**
 * The texts of a job. Those of the code always come from this release's manifest: the folder keeps only the
 * choice, so no file in it can bring in another text or key. Page texts come from the kept file; the import
 * compares each key and fingerprint with the store and refuses a text that is not there.
 */
async function planOf(dir, { language: code, kind, area }) {
  const kit = requireOfApi('@mondapac/translation-kit');
  const { MANIFEST } = requireOfApi('@mondapac/translation-kit/manifest');
  const kinds = [...kit.TRANSLATION_KINDS, 'page'];
  if (!kinds.includes(kind)) throw new UsageError(`--kind is one of ${kinds.join(', ')}`);
  const { language, glossary } = await loadLanguage(code);
  const keys =
    kind === 'page'
      ? (await readPages(pagesFile(dir))).texts
      : MANIFEST.keys.filter(
          (entry) => entry.kind === kind && (area === undefined || kit.areaOf(entry.key) === area),
        );
  if (keys.length === 0) throw new UsageError('no texts there');
  return { kit, language, glossary, kind, job: kit.planJob(keys, glossary) };
}

/** The drafts of the job's texts; an answer to a text that left the release is dropped with a word. */
function readDrafts(dir, texts) {
  const drafts = readFolder(path.join(dir, 'drafts'));
  const known = new Set(texts.map(({ id }) => id));
  const gone = [...drafts.keys()].filter((id) => !known.has(id));
  for (const id of gone) drafts.delete(id);
  if (gone.length > 0) console.warn(`${gone.length} drafts answer no text of this job: left out`);
  return drafts;
}

/** Writes the texts that have no draft yet, so a later release or a new part of the work continues. */
async function prepare(dir, { language: code, kind, area, pages }) {
  const file = path.join(dir, 'job.json');
  const choice = { language: code, kind, ...(area === undefined ? {} : { area }) };
  if (existsSync(file) && JSON.stringify(readJson(file)) !== JSON.stringify(choice)) {
    throw new UsageError(`${dir} holds another job: use a new folder`);
  }
  if (kind === 'page') {
    if (area !== undefined) throw new UsageError('--area: page texts are drafted together');
    if (pages === undefined) throw new UsageError("--kind page needs --pages <translator's file>");
    const { texts, leftOut } = await readPages(pages);
    // Before the copy: a wrong file must not take the place of the good one.
    if (texts.length === 0)
      throw new UsageError(`--pages ${pages}: no texts of the platform's pages`);
    mkdirSync(dir, { recursive: true });
    if (path.resolve(pages) !== pagesFile(dir)) copyFileSync(pages, pagesFile(dir));
    if (leftOut.length > 0) {
      console.log(`${leftOut.length} other page texts (home, menus, campaigns …) left to people`);
    }
  } else if (pages !== undefined) throw new UsageError('--pages goes with --kind page');
  const { kit, language, glossary, job } = await planOf(dir, choice);
  for (const name of ['drafts', 'verdicts']) mkdirSync(path.join(dir, name), { recursive: true });
  writeJson(file, choice);
  const drafts = readDrafts(dir, job.texts);
  const open = job.texts.filter(({ id }) => !drafts.has(id));
  const parts = kit.splitByWords(open, PART_WORDS);
  writeParts(
    path.join(dir, 'todo'),
    parts.map((texts) => ({
      language: language.englishName,
      pluralForms: language.pluralCategories,
      glossary: kit.glossaryFor(texts, glossary),
      keepAsWritten: glossary.keep,
      texts: texts.map(({ id, english, keys: places, note }) => ({ id, english, places, note })),
    })),
  );
  console.log(
    `${open.length} texts to draft in ${parts.length} parts, ${drafts.size} drafted before, ` +
      `${job.copied.length} copied as they are`,
  );
}

/** Reads the answers and judges every one. */
async function judge(dir) {
  const { kit, language, glossary, kind, job } = await planOf(
    dir,
    readJson(path.join(dir, 'job.json')),
  );
  const { hasClaimWord, hasClaimWordIn } = requireOfApi('@mondapac/shared-kernel');
  const drafts = readDrafts(dir, job.texts);
  const verdicts = new Map();
  for (const [id, verdict] of readFolder(path.join(dir, 'verdicts'))) {
    if (verdict === 'same') verdicts.set(id, { same: true });
    else if (typeof verdict === 'string' && verdict.trim() !== '') {
      verdicts.set(id, { same: false, why: verdict });
    } else throw new UsageError(`verdicts: ${id} is neither "same" nor what is different`);
  }
  const context = {
    language: language.code,
    pluralCategories: language.pluralCategories,
    glossary,
    claimsOf: (english, text) => ({
      english: hasClaimWord(english),
      text: hasClaimWordIn(language.code, text),
    }),
    panel: kit.PANELS.includes(kind),
    verdicts,
  };
  const judged = [
    ...job.texts.map((text) => kit.judgeDraft(text, drafts.get(text.id), context)),
    ...job.copied.map((text) => kit.judgeDraft(text, text.english, context)),
  ];
  const all = (part) => judged.flatMap((entry) => entry[part]);
  return {
    kit,
    language,
    rows: all('rows'),
    problems: all('problems'),
    doubts: all('doubts'),
    // Two texts can have the same words; they are read once.
    readings: [...new Map(all('readings').map((entry) => [entry.id, entry])).values()],
  };
}

const countBy = (entries) => {
  const counts = {};
  for (const { code } of entries) counts[code] = (counts[code] ?? 0) + 1;
  return Object.entries(counts)
    .map(([code, count]) => `${code} ${count}`)
    .join(', ');
};

async function check(dir) {
  const { rows, problems, doubts } = await judge(dir);
  writeJson(path.join(dir, 'report.json'), { problems, doubts });
  console.log(`${rows.length} rows ready; report.json has the details`);
  if (doubts.length > 0) console.log(`doubts: ${countBy(doubts)}`);
  if (problems.length > 0) {
    console.error(`to repair: ${countBy(problems)}`);
    process.exitCode = 1;
  }
}

async function compare(dir) {
  const { kit, language, readings } = await judge(dir);
  const parts = kit.splitByWords(readings, PART_WORDS);
  // Only the two texts and what to keep: no key, no doubt and no word of the first translator.
  writeParts(
    path.join(dir, 'compare'),
    parts.map((texts) => ({ language: language.englishName, texts })),
  );
  console.log(`${readings.length} texts to read a second time in ${parts.length} parts`);
}

async function packageFiles(dir, { model, run }) {
  const kit = requireOfApi('@mondapac/translation-kit');
  for (const [name, value] of Object.entries({ model, run })) {
    if (!kit.AI_SOURCE_NAME.test(value ?? ''))
      throw new UsageError(`--${name}: a plain name of up to 64 signs`);
  }
  const { language, rows, problems } = await judge(dir);
  if (problems.length > 0) {
    throw new UsageError(`${problems.length} texts to repair first: run check`);
  }
  const ExcelJS = requireOfApi('exceljs');
  const { guardCell } = requireOfApi('@mondapac/platform-import');
  const out = path.join(dir, 'files');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const files = Math.ceil(rows.length / FILE_ROWS);
  for (let index = 0; index < files; index += 1) {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet(language.englishName);
    const [key, fingerprint, ...marks] = kit.AI_DRAFT_COLUMNS;
    sheet.addRow([
      key,
      fingerprint,
      kit.aiDraftColumn(language.englishName),
      ...marks,
      kit.HUMAN_REVIEW_COLUMN,
    ]);
    for (const row of rows.slice(index * FILE_ROWS, (index + 1) * FILE_ROWS)) {
      sheet.addRow([
        row.key,
        row.fingerprint,
        guardCell(row.text),
        row.doubts.join(' ') || kit.NO_DOUBT,
        guardCell(row.details),
        model,
        run,
        row.needsHumanReview ? 'yes' : '',
      ]);
    }
    await book.xlsx.writeFile(path.join(out, `${language.code}-${index + 1}.xlsx`));
  }
  const doubtful = rows.filter(({ doubts }) => doubts.length > 0).length;
  const review = rows.filter(({ needsHumanReview }) => needsHumanReview).length;
  console.log(
    `${rows.length} rows in ${files} files, ${doubtful} of them doubtful, ${review} need human review`,
  );
}

/** The path with its links resolved, also when its last folders do not exist yet. */
function realPathOf(wanted) {
  if (existsSync(wanted)) return realpathSync(wanted);
  return path.join(realPathOf(path.dirname(wanted)), path.basename(wanted));
}

const COMMANDS = { prepare, check, compare, package: packageFiles };

async function main() {
  const text = { type: 'string' };
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      dir: text,
      language: text,
      kind: text,
      area: text,
      pages: text,
      model: text,
      run: text,
    },
  });
  const command = Object.hasOwn(COMMANDS, positionals[0] ?? '') ? COMMANDS[positionals[0]] : null;
  if (command === null || positionals.length !== 1 || values.dir === undefined) {
    throw new UsageError('usage: drafts.mjs prepare|check|compare|package --dir <folder> …');
  }
  const dir = realPathOf(path.resolve(values.dir));
  const root = realpathSync(ROOT);
  if (dir === root || dir.startsWith(root + path.sep)) {
    throw new UsageError('--dir: a folder outside the repository, so that no draft is committed');
  }
  await command(dir, values);
}

try {
  await main();
} catch (error) {
  // A mistake in the call or in a file says what it is; anything else keeps its stack.
  console.error(error instanceof UsageError ? error.message : error);
  process.exitCode = 1;
}
