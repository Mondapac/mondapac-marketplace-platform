import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// The permit for a transfer above the Market's limit may be asked by one module only: the one that
// knows what an admin approved (accounting 0.4).

const MODULES = join(__dirname, '../src/modules');
const NAMES = /PAYMENTS_TRANSFER_PERMIT_FACADE|PaymentsTransferPermitFacade/;

describe('the transfer permit facade', () => {
  it('is used by commission-payouts and by nothing else', () => {
    const users = readdirSync(MODULES, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .filter((file) => NAMES.test(readFileSync(join(MODULES, file), 'utf8')))
      .map((file) => relative(MODULES, join(MODULES, file)).split(/[\\/]/)[0]);
    expect([...new Set(users)].sort()).toEqual(['commission-payouts', 'payments']);
  });
});
