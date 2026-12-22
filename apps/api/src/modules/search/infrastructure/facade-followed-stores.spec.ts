import { Logger } from '@nestjs/common';
import { parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { EngagementFacade } from '../../engagement';
import { FacadeFollowedStores } from './facade-followed-stores';

// What a customer follows, read from engagement under the customer's own context: in calls of at
// most 100 stores, all or nothing, and never named in a log.

const idOf = <K extends string>(n: number): Id<K> => {
  const parsed = parseId<K>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};

describe.each(['AU', 'ZZ'] as const)('FacadeFollowedStores, Market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'anonymous', 'fol-abcdef-1');
  const account = idOf<'Account'>(0xa1);
  const sellers = Array.from({ length: 230 }, (_, n) => idOf<'Seller'>(n + 1));
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  const make = (followedAmong: (...args: never[]) => unknown) =>
    new FacadeFollowedStores({ followedAmong } as unknown as EngagementFacade);

  it('asks in batches of 100 with the same context and account, and joins the answers', async () => {
    const calls: { context: CallContext; accountId: string; count: number }[] = [];
    const follows = new Set([sellers[0]!, sellers[150]!, sellers[229]!]);
    const reader = make(
      (ctx: CallContext, accountId: Id<'Account'>, ids: readonly Id<'Seller'>[]) => {
        calls.push({ context: ctx, accountId, count: ids.length });
        return Promise.resolve({ ok: true, value: ids.filter((id) => follows.has(id)) });
      },
    );

    expect(await reader.followedAmong(context, account, sellers)).toEqual(follows);
    expect(calls.map((c) => c.count)).toEqual([100, 100, 30]);
    for (const call of calls) {
      expect(call.context).toBe(context);
      expect(call.accountId).toBe(account);
    }
  });

  it('is null, never a part of the follows, when one batch is refused or throws', async () => {
    let n = 0;
    const refused = make(() => {
      n += 1;
      return Promise.resolve(
        n === 1 ? { ok: true, value: [sellers[0]] } : { ok: false, error: { code: 'x.refused' } },
      );
    });
    const thrown = make(() => Promise.reject(new TypeError(`failed for ${account}`)));

    expect(await refused.followedAmong(context, account, sellers)).toBeNull();
    expect(await thrown.followedAmong(context, account, sellers)).toBeNull();
    const base = { msg: 'search.followed-stores-refused', marketId: code };
    expect(warn.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      { ...base, code: 'x.refused', correlationId: 'fol-abcdef-1' },
      { ...base, code: 'TypeError', correlationId: 'fol-abcdef-1' },
    ]);
  });
});
