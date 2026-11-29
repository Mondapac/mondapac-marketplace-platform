// Pack "promotions": switches the Market's promotions on. The switch is a runtime row
// (`promotions.market_settings`, no row means off; docs/modules/promotions/notes.md), so a freshly
// loaded environment has every discount, code and flash sale off and the buyer site shows none.
// The platform admin moves it to `active` through the same API the panel uses (permission
// promotions.settings.manage; a reviewed write is approved by the reviewer admin). Idempotent: a
// Market that is already active is left alone and no audit row is written.
import { settle, write } from './requests.mjs';

export async function promotionsPack({ admin, reviewer, log }) {
  const current = await admin.ok('GET', '/promotions/admin/settings');
  if (current.status === 'active') {
    log('  promotions already active');
    return;
  }
  const pending = [];
  await write(
    admin,
    'PUT',
    '/promotions/admin/settings',
    { status: 'active' },
    pending,
    'promotions on',
  );
  await settle(reviewer, pending, log);
  const after = await admin.ok('GET', '/promotions/admin/settings');
  if (after.status !== 'active')
    throw new Error(`promotions did not turn on (status ${after.status})`);
  log('  promotions switched on for the Market');
}
