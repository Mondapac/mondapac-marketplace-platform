// Machine drafts of the platform's own texts (ADR-0068 decision 5; docs/modules/languages/drafts.md):
// cuts the English of one language and one place into parts for a machine translator that works
// OUTSIDE the product, checks what it wrote, asks for a second reading, and writes the XLSX files the
// admin imports as AI drafts. This script calls no model and reads no database: its only source is the
// key manifest of the release, which holds the fixed texts of the code and no seller or customer data.
//
// Usage (first: pnpm --filter "@mondapac/api^..." build; run it with
// node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON):
//   drafts.mjs prepare --dir <folder> --language fa --kind site [--area cart]
//   drafts.mjs check   --dir <folder>
//   drafts.mjs compare --dir <folder>
//   drafts.mjs package --dir <folder> --model <name> --run <name>
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
/** The model and the run are shown in the panel and kept in the history: plain short names. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u;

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

async function prepare(dir, { language: code, kind, area }) {
  const kit = requireOfApi('@mondapac/translation-kit');
  const { MANIFEST } = requireOfApi('@mondapac/translation-kit/manifest');
  if (!kit.TRANSLATION_KINDS.includes(kind)) {
    throw new UsageError(`--kind is one of ${kit.TRANSLATION_KINDS.join(', ')}`);
  }
  if (existsSync(path.join(dir, 'job.json'))) {
    throw new UsageError(`${dir} already holds a job: use a new folder`);
  }
  const { language, glossary } = await loadLanguage(code);
  const keys = MANIFEST.keys.filter(
    (entry) => entry.kind === kind && (area === undefined || kit.areaOf(entry.key) === area),
  );
  if (keys.length === 0) throw new UsageError('no texts there');
  const job = kit.planJob(keys, glossary);
  mkdirSync(path.join(dir, 'drafts'), { recursive: true });
  mkdirSync(path.join(dir, 'verdicts'), { recursive: true });
  writeJson(path.join(dir, 'job.json'), {
    language: code,
    kind,
    manifest: MANIFEST.hash,
    texts: job.texts,
    copied: job.copied,
  });
  const parts = kit.splitByWords(job.texts, PART_WORDS);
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
    `${keys.length} keys: ${job.texts.length} texts to draft in ${parts.length} parts, ` +
      `${job.copied.length} copied as they are, ${job.humanOnly.length} left to people`,
  );
}

/** Reads the job and judges every draft of it. */
async function judge(dir) {
  const kit = requireOfApi('@mondapac/translation-kit');
  const { hasClaimWord, hasClaimWordIn } = requireOfApi('@mondapac/shared-kernel');
  const job = readJson(path.join(dir, 'job.json'));
  const { language, glossary } = await loadLanguage(job.language);
  const drafts = readFolder(path.join(dir, 'drafts'));
  const known = new Set(job.texts.map(({ id }) => id));
  const strange = [...drafts.keys()].find((id) => !known.has(id));
  if (strange !== undefined) throw new UsageError(`drafts: ${strange} is no text of this job`);
  const verdicts = new Map();
  for (const [id, verdict] of readFolder(path.join(dir, 'verdicts'))) {
    if (verdict === 'same') verdicts.set(id, { same: true });
    else if (typeof verdict === 'string' && verdict.trim() !== '') {
      verdicts.set(id, { same: false, why: verdict });
    } else throw new UsageError(`verdicts: ${id} is neither "same" nor what is different`);
  }
  const context = {
    language: job.language,
    pluralCategories: language.pluralCategories,
    glossary,
    isNewClaim: (english, text) => !hasClaimWord(english) && hasClaimWordIn(job.language, text),
    panel: kit.PANELS.includes(job.kind),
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
  for (const [name, value] of Object.entries({ model, run })) {
    if (!NAME.test(value ?? '')) throw new UsageError(`--${name}: a plain name of up to 64 signs`);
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
    sheet.addRow(['Key', 'Fingerprint', language.englishName, 'Check', 'Model', 'Run']);
    for (const row of rows.slice(index * FILE_ROWS, (index + 1) * FILE_ROWS)) {
      sheet.addRow([
        row.key,
        row.fingerprint,
        guardCell(row.text),
        row.doubts.join(' '),
        model,
        run,
      ]);
    }
    await book.xlsx.writeFile(path.join(out, `${language.code}-${index + 1}.xlsx`));
  }
  const doubtful = rows.filter(({ doubts }) => doubts.length > 0).length;
  console.log(`${rows.length} rows in ${files} files, ${doubtful} of them doubtful`);
}

const COMMANDS = { prepare, check, compare, package: packageFiles };

async function main() {
  const text = { type: 'string' };
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { dir: text, language: text, kind: text, area: text, model: text, run: text },
  });
  const command = Object.hasOwn(COMMANDS, positionals[0] ?? '') ? COMMANDS[positionals[0]] : null;
  if (command === null || positionals.length !== 1 || values.dir === undefined) {
    throw new UsageError('usage: drafts.mjs prepare|check|compare|package --dir <folder> …');
  }
  const dir = path.resolve(values.dir);
  if (dir === ROOT || dir.startsWith(ROOT + path.sep)) {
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
