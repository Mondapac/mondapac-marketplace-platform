import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { IdentityFacade } from '../../identity';
import { IdentityCreditPeople } from './identity-credit-people';

const id = (n: number): Id<'Account'> => {
  const parsed = parseId<'Account'>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const context = testCallContext(testMarketContext('ZZ', 'default'), 'system', 'credit-people');
const refusal = (code: string) => Promise.resolve({ ok: false, error: { code } });
const peopleOf = (identity: object) => new IdentityCreditPeople(identity as IdentityFacade);

describe('IdentityCreditPeople', () => {
  it('names customers in batches of 100, each once, and reads a blank name as none', async () => {
    const asked: number[] = [];
    const people = peopleOf({
      customerAccountSummaries: (_: unknown, ids: readonly string[]) => {
        asked.push(ids.length);
        return Promise.resolve({
          ok: true,
          value: ids.map((accountId) => ({ accountId, displayName: ' ', email: 'a@example.test' })),
        });
      },
    });
    const ids = Array.from({ length: 101 }, (_, n) => id(n + 1));
    const names = await people.customers(context, [...ids, id(1)]);
    expect(asked).toEqual([100, 1]);
    expect(names).toHaveProperty('size', 101);
    expect((names as ReadonlyMap<string, unknown>).get(id(1))).toEqual({
      displayName: null,
      email: 'a@example.test',
    });
  });

  it('tells a refusal from a fault, and never throws', async () => {
    const denied = peopleOf({
      customerAccountSummaries: () => refusal('access.denied'),
      searchCustomerAccounts: () => refusal('access.denied'),
      changeActors: () => refusal('access.denied'),
    });
    expect(await denied.customers(context, [id(1)])).toBe('denied');
    expect(await denied.search(context, 'sara')).toBe('denied');
    expect(await denied.admins(context, [id(1)])).toEqual(new Map());
    const down = () => Promise.reject(new Error('down'));
    const broken = peopleOf({
      customerAccountSummaries: down,
      searchCustomerAccounts: down,
      changeActors: down,
    });
    expect(await broken.customers(context, [id(1)])).toBe('unavailable');
    expect(await broken.search(context, 'sara')).toBe('unavailable');
    expect(await broken.admins(context, [id(1)])).toEqual(new Map());
  });
});
