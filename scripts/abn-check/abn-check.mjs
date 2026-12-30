// Asks ABN Lookup (abr.business.gov.au) about a few numbers and writes down how its answers look.
// Run: node abn-check.mjs   (Node 20 or newer, no packages). It asks for the GUID; nothing you paste
// is shown, saved or sent anywhere but to the register. Names, numbers and postcodes of people are
// left out of the result file. The result file may be shared; the GUID may not.
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const BASE = 'https://abr.business.gov.au/json/';
const WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
const MAX_DETAILS = 20;

const valid = (abn) =>
  [...abn].reduce((sum, digit, i) => sum + (Number(digit) - (i === 0 ? 1 : 0)) * WEIGHTS[i], 0) % 89 === 0;

/** A number with correct check digits for nine digits that are very unlikely to be issued. */
function withCheckDigits(nine) {
  for (let n = 10; n < 100; n += 1) if (valid(`${n}${nine}`)) return `${n}${nine}`;
  throw new Error('no check digits');
}

function askHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) return reject(new Error('Run this in a normal command window.'));
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    let text = '';
    const finish = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
    };
    const onData = (chunk) => {
      // Terminals may wrap a paste in "bracketed paste" marks.
      for (const char of chunk.replace(/\x1b\[20[01]~/g, '')) {
        if (char === '\u0003') {
          finish();
          return reject(new Error('Stopped.'));
        }
        if (char === '\r' || char === '\n') {
          finish();
          return resolve(text.trim());
        }
        if (char === '\b' || char === '\u007f') text = text.slice(0, -1);
        else text += char;
      }
    };
    stdin.on('data', onData);
  });
}

let guid = '';
const scrub = (text) => text.replaceAll(new RegExp(guid, 'gi'), '[GUID]');

async function ask(page, params) {
  const query = new URLSearchParams({ ...params, callback: 'callback', guid });
  const signal = AbortSignal.timeout(15_000);
  const started = Date.now();
  let response;
  let text;
  try {
    response = await fetch(`${BASE}${page}?${query}`, {
      headers: { accept: 'application/json, text/javascript' },
      redirect: 'manual',
      signal,
    });
    text = await response.text();
  } catch (error) {
    // The error itself is not shown: it could quote the address, which holds the GUID.
    return { failure: signal.aborted ? 'timeout' : `network ${error?.cause?.code ?? ''}`.trim() };
  }
  const facts = {
    http: response.status,
    type: response.headers.get('content-type'),
    ms: Date.now() - started,
    bytes: Buffer.byteLength(text),
  };
  const body = text.trim();
  if (!body.startsWith('callback(') || !body.endsWith(')')) {
    return { ...facts, failure: 'not callback(...)', start: scrub(body.slice(0, 40)), end: scrub(body.slice(-10)) };
  }
  try {
    return { ...facts, record: JSON.parse(body.slice('callback('.length, -1)) };
  } catch {
    return { ...facts, failure: 'not JSON' };
  }
}

/** The shape of a text, without what it says: "SMITH, JOHN" becomes "AAAAA, AAAA". */
const shape = (value) =>
  typeof value === 'string' ? value.replace(/\p{L}/gu, 'A').replace(/\d/g, '9') : value;

function masked(record) {
  if (typeof record !== 'object' || record === null) return record;
  const out = { ...record };
  if (Array.isArray(out.BusinessName)) out.BusinessName = `[list of ${out.BusinessName.length}]`;
  // Only a record that says it is an organisation keeps its name and number.
  const organisation = typeof out.EntityTypeCode === 'string' && !['', 'IND'].includes(out.EntityTypeCode);
  if (!organisation) {
    for (const key of ['Abn', 'Acn', 'EntityName', 'AddressPostcode']) {
      if (key in out) out[key] = shape(out[key]);
    }
  }
  return out;
}

const results = [];
function keep(label, answer, asked) {
  const { record, ...facts } = answer;
  const sameNumber =
    asked && typeof record?.Abn === 'string' ? record.Abn.replace(/\s/g, '') === asked : undefined;
  results.push({ label, ...facts, sameNumber, record: masked(record) });
  const said = answer.failure ?? (record?.Message || record?.AbnStatus || 'no status');
  console.log(`  ${label}: ${scrub(String(said))}`);
}

async function main() {
  console.log('ABN Lookup check. The GUID stays on this computer and is not shown while you paste it.');
  guid = await askHidden('Paste the GUID and press Enter: ');
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(guid)) {
    throw new Error('That is not a complete GUID. Copy it from the email again and restart.');
  }

  const first = await ask('AbnDetails.aspx', { abn: '51824753556' });
  keep('Tax Office (active, public)', first, '51824753556');
  const usable = first.record?.AbnStatus === 'Active';
  if (usable) {
    const fixed = [
      ['large company', '88000014675'],
      ['published test: suppressed', '34241177887'],
      ['published test: replaced', '30613501612'],
      ['published test: re-issued', '40348075953'],
      ['published test: several GST periods', '76093555992'],
      ['correct check digits, not issued (1)', withCheckDigits('999999999')],
      ['correct check digits, not issued (2)', withCheckDigits('999999998')],
      ['wrong check digits', '51824753557'],
    ];
    for (const [label, abn] of fixed) keep(label, await ask('AbnDetails.aspx', { abn }), abn);

    // Finds a cancelled number, a sole trader and a business without GST through the name search.
    const wanted = {
      cancelled: (r) => r.AbnStatus === 'Cancelled',
      'sole trader with GST': (r) => r.AbnStatus === 'Active' && r.EntityTypeCode === 'IND' && Boolean(r.Gst),
      'sole trader without GST': (r) => r.AbnStatus === 'Active' && r.EntityTypeCode === 'IND' && !r.Gst,
      'organisation without GST': (r) =>
        r.AbnStatus === 'Active' && Boolean(r.EntityTypeCode) && r.EntityTypeCode !== 'IND' && !r.Gst,
    };
    const candidates = new Set();
    for (const name of ['halal', 'john smith', 'community association']) {
      const { record, ...facts } = await ask('MatchingNames.aspx', { name, maxResults: '10' });
      const names = Array.isArray(record?.Names) ? record.Names : [];
      results.push({ label: `name search "${name}"`, ...facts, message: record?.Message, found: names.length });
      for (const entry of names) {
        const abn = String(entry?.Abn ?? '').replace(/\s/g, '');
        if (/^\d{11}$/.test(abn)) candidates.add(abn);
      }
    }
    let asked = 0;
    for (const abn of candidates) {
      if (asked >= MAX_DETAILS || Object.keys(wanted).length === 0) break;
      asked += 1;
      const answer = await ask('AbnDetails.aspx', { abn });
      if (!answer.record) continue;
      for (const [label, test] of Object.entries(wanted)) {
        if (test(answer.record)) {
          keep(label, answer, abn);
          delete wanted[label];
        }
      }
    }
    for (const label of Object.keys(wanted)) {
      results.push({ label, failure: `not among ${asked} numbers` });
      console.log(`  ${label}: none found`);
    }
  }

  const file = path.resolve('abn-check-result.txt');
  writeFileSync(file, `${scrub(JSON.stringify({ at: new Date().toISOString(), results }, null, 2))}\n`);
  console.log(`\n${usable ? 'Finished.' : 'Stopped after the first number.'} Send this file: ${file}`);
}

main().catch((error) => {
  console.error(guid ? scrub(String(error?.message)) : String(error?.message));
  process.exitCode = 1;
});
