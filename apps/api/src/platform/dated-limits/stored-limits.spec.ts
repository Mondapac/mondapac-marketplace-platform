import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { StoredLimits, type LimitDefinition } from '.';

// A node of an older release beside a newer one: a limit it does not know must not stop it from
// reading the others. The rows themselves are read and written in the database spec of each module.

type Setting = 'fee-cap' | 'staff-cap';

const market = testMarketContext('ZZ', 'default');
const KNOWN = { marketId: 'ZZ', setting: { in: ['fee-cap', 'staff-cap'] } };

it('asks only for the limits it knows, in every read', async () => {
  const asked: unknown[] = [];
  const none = () => Promise.resolve({ count: 0 });
  const limits = new StoredLimits<Setting>(
    () => ({
      versions: {
        findMany: (args) => {
          asked.push((args as { where: unknown }).where);
          return Promise.resolve([]);
        },
        createMany: none,
        updateMany: none,
      },
      locks: { createMany: none, updateMany: none },
    }),
    [{ setting: 'fee-cap' }, { setting: 'staff-cap' }] as LimitDefinition<Setting>[],
  );
  const parsed = parseId<'LimitVersion'>('01990000-0000-7000-8000-000000000001');
  if (!parsed.ok) throw new Error('bad id');
  const id: Id<'LimitVersion'> = parsed.value;
  expect(await limits.live(market)).toEqual([]);
  expect(await limits.latest(market, 5)).toEqual([]);
  expect(await limits.find(market, id)).toBeNull();
  expect(asked).toEqual([{ ...KNOWN, cancelledAt: null }, KNOWN, { ...KNOWN, id }]);
});
