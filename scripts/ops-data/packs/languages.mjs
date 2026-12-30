// Pack "languages": the buyer site's draft translations (language module, after phase 10; john,
// 5 Dec 2026). Adds each language of the scenario to the Market as a Draft and imports its draft
// texts through the import the admin uses (`POST /languages/admin/translations/import`, phase 6): the
// same XLSX reader, fingerprint check, ICU and claim checks as a file a translator sends back. No raw
// seed and no migration.
//
// The texts are `scripts/ops-data/translations/draft-fa-ar.json` (from the translator workbook of
// 5 Dec, design/content/language-module/translator-text-fa-ar-draft.xlsx). An AI wrote them, so every
// row goes in as an AI draft (ADR-0068): English is shown until a person approves the text in the
// Translations list. Nothing compared these drafts with the English a second time, so each one is
// marked `not-compared`. The API marks the texts that a specialist looks at later (legal, consent,
// certificates) with "Needs human review".
//
// The language stays a Draft: nothing here publishes it, so buyers see no change. Publishing goes
// through the publish gate (phase 10). A language that already has texts is left alone, so a rerun
// never overwrites a translator's work.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT } from '../guard.mjs';

const TRANSLATIONS = resolve(ROOT, 'scripts/ops-data/translations/draft-fa-ar.json');
/** Who wrote the texts, for the history of each one. */
const MODEL = 'claude';
const RUN = 'draft-fa-ar-2026-12-05';
const COLUMNS = ['Key', 'Fingerprint', 'Check', 'Details', 'Model', 'Run'];

/** The API's own XLSX writer and formula guard, so the loader adds no dependency. */
function apiRequire() {
  return createRequire(resolve(ROOT, 'apps/api/package.json'));
}

/** The rows of one language. The fourth cell says in one word what the draft check of 5 Dec found. */
export function draftsOf(rows) {
  return rows.map((row) => {
    const [key, fingerprint, text, reason = ''] = row;
    if ([key, fingerprint, text, reason].some((cell) => typeof cell !== 'string'))
      throw new Error(`draft translations: bad row ${JSON.stringify(row).slice(0, 80)}`);
    return { key, fingerprint, text, details: reason };
  });
}

/** The file of AI drafts the import reads: one sheet named after the language. */
async function workbookOf(englishName, rows) {
  const require = apiRequire();
  const ExcelJS = require('exceljs');
  const { guardCell } = require('@mondapac/platform-import');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(englishName);
  sheet.addRow([...COLUMNS, `AI draft: ${englishName}`]);
  for (const row of rows) {
    sheet.addRow([
      row.key,
      row.fingerprint,
      'not-compared',
      row.details,
      MODEL,
      RUN,
      guardCell(row.text),
    ]);
  }
  return Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
}

async function importRows(admin, language, englishName, rows, log) {
  if (rows.length === 0) return null;
  const report = await admin.ok('POST', '/languages/admin/translations/import', {
    language,
    data: await workbookOf(englishName, rows),
    aiDrafts: true,
  });
  log(
    `  ${language}: ${report.rowsRead} rows, ${report.drafts} AI drafts, ` +
      `${report.unchanged} unchanged, ${report.kept} kept, ${report.refused} refused`,
  );
  for (const row of report.refusedRows) {
    log(`    refused row ${row.rowNumber} ${row.key}: ${row.code}`);
  }
  return report;
}

export async function languagesPack({ admin, scenario, log }) {
  const wanted = scenario.languages ?? [];
  if (wanted.length === 0) {
    log('  no languages in the scenario');
    return [];
  }
  const file = JSON.parse(readFileSync(TRANSLATIONS, 'utf8'));
  const listed = await admin.ok('GET', '/languages/admin/languages');
  const reports = [];
  for (const language of wanted) {
    const rows = file.languages[language];
    if (rows === undefined) throw new Error(`no draft translations for ${language}`);
    let entry = listed.languages.find((row) => row.code === language);
    if (entry === undefined) {
      const added = await admin.ok('POST', '/languages/admin/languages', { language });
      entry = added.language;
      log(`  ${language} added to the Market as a Draft`);
    }
    if (entry.state !== 'draft') {
      log(`  ${language} is ${entry.state}: left alone (the import is for a Draft language)`);
      continue;
    }
    const coverage = await admin.ok('GET', '/languages/admin/translations/coverage');
    const counts = coverage.languages.find((row) => row.language === language)?.counts ?? {};
    const saved = Object.entries(counts)
      .filter(([status]) => status !== 'missing')
      .reduce((sum, [, count]) => sum + count, 0);
    if (saved > 0) {
      log(`  ${language} already has ${saved} texts: left alone`);
      continue;
    }
    const englishName = entry.englishName;
    if (typeof englishName !== 'string') throw new Error(`${language} has no English name`);
    const report = await importRows(admin, language, englishName, draftsOf(rows), log);
    reports.push({ language, report });
  }
  return reports;
}
