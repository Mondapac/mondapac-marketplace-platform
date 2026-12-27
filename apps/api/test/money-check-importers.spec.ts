import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// The nightly money check (accounting 1.3) reads every payment, refund and transfer of a Market as
// the system: each of its two facades has one user.

const MODULES = join(__dirname, '../src/modules');

const usersOf = (names: RegExp): string[] => {
  const users = readdirSync(MODULES, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .filter((file) => names.test(readFileSync(join(MODULES, file), 'utf8')))
    .map((file) => relative(MODULES, join(MODULES, file)).split(/[\\/]/)[0]!);
  return [...new Set(users)].sort();
};

describe('the money check facades', () => {
  it('lets commission-payouts, and nothing else, ask payments to compare a day', () => {
    expect(usersOf(/PAYMENTS_MONEY_CHECK_FACADE|PaymentsMoneyCheckFacade/)).toEqual([
      'commission-payouts',
      'payments',
    ]);
  });

  it('lets payments, and nothing else, read the orders and refunds of a day', () => {
    expect(usersOf(/ORDERING_MONEY_CHECK_FACADE|OrderingMoneyCheckFacade/)).toEqual([
      'ordering',
      'payments',
    ]);
  });
});
