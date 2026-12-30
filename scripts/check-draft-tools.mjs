// Draft tools check (translation plan 2.1): after `pnpm build`, runs scripts/translation/drafts.mjs from
// `prepare` to `package` on the cart texts of the built manifest, with made-up answers, and reads the
// files back; then `prepare` on the page texts of a small translator's file. The rules have their unit
// tests in packages/translation-kit; this is about the script.
//
// Usage: node scripts/check-draft-tools.mjs   (run by `pnpm build`)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fromApi = createRequire(path.join(root, 'apps/api/package.json'));
const temp = mkdtempSync(path.join(tmpdir(), 'draft-tools-'));
const dir = path.join(temp, 'job');

function run(command, ...args) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      path.join(root, 'scripts/translation/drafts.mjs'),
      command,
      ...args,
    ],
    { encoding: 'utf8' },
  );
  return { status, output: stdout + stderr };
}
const ok = (...args) => {
  const { status, output } = run(...args);
  assert.equal(status, 0, output);
  return output;
};
const refused = (pattern, ...args) => {
  const { status, output } = run(...args);
  assert.equal(status, 1, output);
  assert.match(output, pattern);
};
const readParts = (folder) =>
  readdirSync(path.join(dir, folder)).flatMap(
    (name) => JSON.parse(readFileSync(path.join(dir, folder, name), 'utf8')).texts,
  );
const answer = (folder, name, entries) =>
  writeFileSync(path.join(dir, folder, name), JSON.stringify(Object.fromEntries(entries)));

try {
  // Japanese has one plural form, so a draft made from the English is a valid message.
  const job = ['--dir', dir, '--language', 'ja', '--kind', 'site', '--area', 'cart'];
  ok('prepare', ...job);
  const texts = readParts('todo');
  assert.ok(texts.length > 50, 'too few cart texts');
  const inside = path.join(temp, 'link');
  symlinkSync(path.join(root, 'docs'), inside);
  refused(/outside the repository/u, 'check', '--dir', path.join(inside, 'job'));

  // Every plural keeps its form `other` alone; the words are the English ones and so all doubtful.
  const draft = (english) => {
    const at = /\{\w+, plural,/u.exec(english);
    if (at === null) return english;
    let depth = 0;
    let out = english.slice(0, at.index) + at[0];
    let end = at.index + at[0].length;
    for (let start = end; ; end += 1) {
      if (english[end] === '{') depth += 1;
      if (english[end] === '}') {
        depth -= 1;
        if (depth < 0) break;
        if (depth === 0) {
          const form = english.slice(start, end + 1);
          if (/^\s*(?:other|=\d+)\s*\{/u.test(form)) out += form;
          start = end + 1;
        }
      }
    }
    return `${out}${draft(english.slice(end))}`;
  };
  const answers = texts.map(({ id, english }) => [id, draft(english)]);
  answer('drafts', 'a.json', answers.slice(1));
  refused(/draft\.missing 1/u, 'check', '--dir', dir);
  refused(/repair first/u, 'package', '--dir', dir, '--model', 'm', '--run', 'r');
  assert.match(ok('prepare', ...job), /^1 texts to draft/u);
  answer('drafts', 'b.json', [...answers.slice(0, 1), ['no-such-text', 'x']]);
  assert.match(ok('check', '--dir', dir), /1 drafts answer no text/u);
  answer('drafts', 'c.json', answers.slice(0, 1));
  refused(/in another file/u, 'check', '--dir', dir);
  rmSync(path.join(dir, 'drafts/c.json'));

  ok('compare', '--dir', dir);
  const readings = readParts('compare');
  assert.deepEqual(Object.keys(readings[0]).sort(), ['english', 'id', 'note', 'text']);
  answer('verdicts', 'a.json', [
    [readings[0].id, '=other'],
    ...readings.slice(1).map(({ id }) => [id, 'same']),
  ]);
  refused(/--model/u, 'package', '--dir', dir, '--model', '=1+1', '--run', 'r');
  ok('package', '--dir', dir, '--model', 'model-1', '--run', 'run-1');

  const { MANIFEST } = fromApi('@mondapac/translation-kit/manifest');
  const { areaOf } = fromApi('@mondapac/translation-kit');
  const wanted = MANIFEST.keys.filter(({ key, kind }) => kind === 'site' && areaOf(key) === 'cart');
  const ExcelJS = fromApi('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(path.join(dir, 'files/ja-1.xlsx'));
  const rows = [];
  book.getWorksheet('Japanese').eachRow((row) => rows.push(row.values.slice(1)));
  const [header, ...data] = rows;
  assert.deepEqual(header, [
    'Key',
    'Fingerprint',
    'AI draft: Japanese',
    'Check',
    'Details',
    'Model',
    'Run',
    'Needs human review',
  ]);
  assert.deepEqual(data.map(([key]) => key).sort(), wanted.map(({ key }) => key).sort());
  assert.ok(
    data.every(([, , , check, , model, run]) => check && model === 'model-1' && run === 'run-1'),
  );
  const other = data.filter(([, , , check]) => check.split(' ').includes('meaning'));
  assert.ok(other.length > 0 && other.every(([, , , , details]) => details.includes('=other')));
  assert.ok(other.every((row) => row[7] === 'yes'));

  // Page texts: from a translator's file, not from the manifest.
  const { fingerprintOf } = fromApi('@mondapac/translation-kit');
  const translatorFile = async (
    name,
    english,
    fingerprint = fingerprintOf(english),
    type = 'page',
  ) => {
    const pages = new ExcelJS.Workbook();
    pages.addWorksheet('Read me').addRow(['Mondapac']);
    const sheet = pages.addWorksheet('Japanese');
    sheet.addRow(['#', 'Type', 'Key', 'English', 'Notes', 'Japanese', 'Fingerprint', 'Status']);
    // The panel writes a text that starts like a formula with a leading quote.
    sheet.addRow(['1', type, 'page.help.m1.b0', `'${english}`, '', '', fingerprint, 'Missing']);
    const popup = 'page.p-019b0000-0000-7000-8000-000000000001.title';
    sheet.addRow(['2', 'page', popup, 'Sale', '', '', fingerprintOf('Sale'), 'Missing']);
    const file = path.join(temp, name);
    await pages.xlsx.writeFile(file);
    return file;
  };
  const pageDir = path.join(temp, 'pages');
  const pageJob = ['--dir', pageDir, '--language', 'ja', '--kind', 'page'];
  const english = '- Read our <l0>help page</l0>';
  refused(/needs --pages/u, 'prepare', ...pageJob);
  const edited = await translatorFile('edited.xlsx', english, fingerprintOf('Other words'));
  refused(/row 2: the English/u, 'prepare', ...pageJob, '--pages', edited);
  const pages = await translatorFile('pages.xlsx', english);
  const said = ok('prepare', ...pageJob, '--pages', pages);
  assert.match(said, /^1 other page texts.*\n1 texts to draft/u);
  // A file without page texts is refused, and the folder keeps the good one.
  const site = await translatorFile('site.xlsx', english, fingerprintOf(english), 'site');
  refused(/no texts of the platform/u, 'prepare', ...pageJob, '--pages', site);
  assert.deepEqual(readFileSync(path.join(pageDir, 'pages.xlsx')), readFileSync(pages));
  const todo = JSON.parse(readFileSync(path.join(pageDir, 'todo/001.json'), 'utf8')).texts;
  assert.deepEqual(
    todo.map((text) => [text.english, text.places]),
    [[english, ['page.help.m1.b0']]],
  );
  refused(/draft\.missing 1/u, 'check', '--dir', pageDir);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
process.stdout.write('draft tools check ok\n');
