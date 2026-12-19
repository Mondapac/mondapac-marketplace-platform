// Pack "business": fills Settings › General › Business details (footer management phase 4) with the
// scenario's company details, so the buyer site's footer company line, the home page's organisation
// data and the mail footer show the real company instead of the brand name. The platform admin saves
// them through the same API the page uses (`PUT settings/admin/business-details`, a fresh two-step
// code for `settings.business-details.change`); a reviewed write is approved by the reviewer admin.
// Runs in every profile, after the admins exist.
//
// Idempotent and never overwrites a person's entry: only a field that is still `none` (version 0,
// the default in force) is written. A field an admin already set, to anything, is left alone.
import { freshCode } from '../lib.mjs';
import { NOTE, settle, write } from './requests.mjs';

const PAGE = '/settings/admin/business-details';
const NONE = 'none';

export async function businessDetailsPack({ admin, reviewer, scenario, secret, log }) {
  const wanted = scenario.business;
  if (wanted === undefined || wanted === null) {
    log('  this scenario has no business details');
    return;
  }
  const current = new Map((await admin.ok('GET', PAGE)).settings.map((row) => [row.code, row]));
  const changes = Object.entries(wanted)
    .filter(([code]) => (current.get(code)?.value ?? NONE) === NONE)
    .map(([code, value]) => ({ code, value, expectedVersion: current.get(code)?.version ?? 0 }));
  if (changes.length === 0) {
    log('  business details already set');
    return;
  }
  const unknown = changes.filter((change) => !current.has(change.code)).map((c) => c.code);
  if (unknown.length > 0)
    throw new Error(`the API has no business detail ${unknown.join(', ')} (scenario out of date)`);
  const verified = await admin.request('POST', '/identity/admin/step-up/verify', {
    actionKey: 'settings.business-details.change',
    code: await freshCode(secret),
  });
  if (verified.status >= 300)
    throw new Error(`step-up: ${verified.status} ${JSON.stringify(verified.body)}`);
  const pending = [];
  await write(admin, 'PUT', PAGE, { changes, note: NOTE }, pending, 'business details');
  await settle(reviewer, pending, log);
  const after = new Map((await admin.ok('GET', PAGE)).settings.map((row) => [row.code, row.value]));
  const missing = changes.filter((change) => after.get(change.code) !== change.value);
  if (missing.length > 0)
    throw new Error(`business details not saved: ${missing.map((c) => c.code).join(', ')}`);
  log(`  business details set (${changes.length} fields)`);
}
