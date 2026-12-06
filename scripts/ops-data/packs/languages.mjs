// Pack "languages": the buyer site's draft translations (language module, after phase 10; john,
// 5 Dec 2026). Adds each language of the scenario to the Market as a Draft and imports its draft
// texts through the translator-file import the admin uses (`POST /languages/admin/translations/import`,
// phase 6): the same XLSX reader, fingerprint check, ICU and claim checks and review states as a
// file a translator sends back. No raw seed and no migration.
//
// The texts are `scripts/ops-data/translations/draft-fa-ar.json` (from the translator workbook of
// 5 Dec, design/content/language-module/translator-text-fa-ar-draft.xlsx). A row with a fourth
// cell is imported as a Draft (work in progress: never shown to buyers, nothing to approve):
//   native-review    the translator asked a native speaker to check the wording;
//   second-approval  the translator marked a claim for a second person, but the claim check finds
//                    no claim word, so a normal import would save it as Reviewed;
//   reworded         the text was reworded after the draft check (the claim check refused it).
// Every other row is imported as a save in the Translations list is: Reviewed, or Needs approval
// when it has a claim word or belongs to a legal page (a second admin approves it later).
//
// The language stays a Draft: nothing here publishes it, so buyers see no change. Publishing goes
// through the publish gate (phase 10). A language that already has texts is left alone, so a rerun
// never overwrites a translator's work.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT } from '../guard.mjs';

const TRANSLATIONS = resolve(ROOT, 'scripts/ops-data/translations/draft-fa-ar.json');
const DRAFT_REASONS = new Set(['native-review', 'second-approval', 'reworded']);

/** The API's own XLSX writer and formula guard, so the loader adds no dependency. */
function apiRequire() {
  return createRequire(resolve(ROOT, 'apps/api/package.json'));
}

/** The rows of one language, split into the normal import and the Draft import. */
export function splitRows(rows) {
  const normal = [];
  const drafts = [];
  for (const row of rows) {
    const [key, fingerprint, text, draft] = row;
    if (typeof key !== 'string' || typeof fingerprint !== 'string' || typeof text !== 'string')
      throw new Error(`draft translations: bad row ${JSON.stringify(row).slice(0, 80)}`);
    if (draft === undefined) normal.push({ key, fingerprint, text });
    else if (DRAFT_REASONS.has(draft)) drafts.push({ key, fingerprint, text });
    else throw new Error(`draft translations: unknown draft reason ${draft} (${key})`);
  }
  return { normal, drafts };
}

/** The translator file the import reads: one sheet named after the language, three columns. */
async function workbookOf(englishName, rows) {
  const require = apiRequire();
  const ExcelJS = require('exceljs');
  const { guardCell } = require('@mondapac/platform-import');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(englishName);
  sheet.addRow(['Key', 'Fingerprint', englishName]);
  for (const row of rows) sheet.addRow([row.key, row.fingerprint, guardCell(row.text)]);
  return Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
}

async function importRows(admin, language, englishName, rows, asDraft, log) {
  if (rows.length === 0) return null;
  const report = await admin.ok('POST', '/languages/admin/translations/import', {
    language,
    data: await workbookOf(englishName, rows),
    asDraft,
  });
  const label = asDraft ? 'as Draft' : 'checked';
  log(
    `  ${language} ${label}: ${report.rowsRead} rows, ${report.reviewed} Reviewed, ` +
      `${report.needsApproval} Needs approval, ${report.drafts} Draft, ` +
      `${report.unchanged} unchanged, ${report.refused} refused`,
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
    const { normal, drafts } = splitRows(rows);
    const englishName = entry.englishName;
    if (typeof englishName !== 'string') throw new Error(`${language} has no English name`);
    const main = await importRows(admin, language, englishName, normal, false, log);
    const draft = await importRows(admin, language, englishName, drafts, true, log);
    reports.push({ language, main, draft });
  }
  return reports;
}
