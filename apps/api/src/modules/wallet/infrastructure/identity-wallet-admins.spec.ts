import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { IdentityWalletAdmins } from './identity-wallet-admins';

// The adapter over identity's facade: names are an extra that may be missing, but who counts as a
// second admin is never guessed.

type Facade = ConstructorParameters<typeof IdentityWalletAdmins>[0];

const id = (n: number): Id<'Account'> => {
  const parsed = parseId<'Account'>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const context = testCallContext(testMarketContext('ZZ', 'default'), 'system', 'wallet-admins-1');
const label = (accountId: Id<'Account'>, displayName: string | null = `Admin ${accountId}`) => ({
  accountId,
  kind: 'member' as const,
  displayName,
});
const over = (facade: Partial<Facade>) => new IdentityWalletAdmins(facade as Facade);

describe('the admins behind a change of a wallet number', () => {
  it('are named in batches of 100, each id once', async () => {
    const ids = Array.from({ length: 101 }, (_, n) => id(n + 1));
    const sizes: number[] = [];
    const admins = over({
      changeActors: (_context, asked) => {
        sizes.push(asked.length);
        return Promise.resolve(ok(asked.map((one) => label(one))));
      },
    });
    const names = await admins.namesOf(context, [...ids, ids[0]!]);
    expect(sizes).toEqual([100, 1]);
    expect(names.size).toBe(101);
    expect(names.get(ids[100]!)).toBe(`Admin ${ids[100]}`);
  });

  it('are left out when they have no name, or when identity refuses or fails', async () => {
    const answers: Facade['changeActors'][] = [
      () => Promise.resolve(ok([label(id(1), null)])),
      () => Promise.resolve(err({ code: 'access.denied' })),
      () => Promise.reject(new Error('down')),
    ];
    for (const changeActors of answers) {
      expect((await over({ changeActors }).namesOf(context, [id(1)])).size).toBe(0);
    }
  });

  it('count as a second admin only when identity says so; null when it cannot say', async () => {
    const answers: [Facade['settledPlatformAdmins'], readonly Id<'Account'>[] | null][] = [
      [() => Promise.resolve(ok([id(1), id(2)])), [id(1), id(2)]],
      [() => Promise.resolve(err({ code: 'access.unavailable' })), null],
      [() => Promise.reject(new Error('down')), null],
    ];
    for (const [settledPlatformAdmins, expected] of answers) {
      expect(await over({ settledPlatformAdmins }).settled(context)).toEqual(expected);
    }
  });
});
