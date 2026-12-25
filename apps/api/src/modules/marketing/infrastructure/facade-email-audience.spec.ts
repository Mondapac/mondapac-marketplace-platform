import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CustomerGroupAudienceFacade } from '../../customers';
import type { LegalFacade } from '../../legal';
import { FacadeEmailAudience } from './facade-email-audience';

// Who a campaign email goes to: those who agreed, narrowed by the group. A read that fails is an
// error, never "nobody" or "everybody".

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const [A, B, C] = [id<'Account'>(1), id<'Account'>(2), id<'Account'>(3)];
const GROUP = id<'CustomerGroup'>(9);

describe('the audience of a campaign email', () => {
  const system = testCallContext(testMarketContext('ZZ', 'default'), 'system');
  let agreed: unknown;
  let agreedToPush: unknown;
  let members: unknown;
  let asked: unknown[];
  let reachable: ReadonlySet<Id<'Account'>> | null;
  const page = (groupId: Id<'CustomerGroup'> | null, channel: 'email' | 'push' = 'email') =>
    new FacadeEmailAudience(
      {
        marketingEmailAudience: () => Promise.resolve(agreed),
        marketingPushAudience: () => Promise.resolve(agreedToPush),
      } as unknown as LegalFacade,
      {
        groupMembersAmong: (_context: unknown, input: unknown) => {
          asked.push(input);
          return Promise.resolve(members);
        },
      } as unknown as CustomerGroupAudienceFacade,
      { reachable: () => Promise.resolve(reachable) },
    ).page(system, { channel, kind: 'offers', groupId, after: null, limit: 2 });

  beforeEach(() => {
    agreed = ok({ accountIds: [A, B], nextAfter: B });
    agreedToPush = ok({ accountIds: [A, B, C], nextAfter: C });
    reachable = new Set([B, C]);
    asked = [];
  });

  it('is everybody who agreed without a group', async () => {
    expect(await page(null)).toEqual({ accountIds: [A, B], nextAfter: B, groupVersion: null });
    expect(asked).toEqual([]);
  });

  it('keeps only the members, with the version of the group they were read at', async () => {
    members = ok({ accountIds: [B], archived: false, version: 4 });
    expect(await page(GROUP)).toEqual({ accountIds: [B], nextAfter: B, groupVersion: 4 });
    expect(asked).toEqual([{ groupId: GROUP, accountIds: [A, B] }]);
  });

  it('is nobody, at no version, in a group that is archived or gone', async () => {
    members = ok({ accountIds: [], archived: true, version: 5 });
    expect(await page(GROUP)).toEqual({ accountIds: [], nextAfter: B, groupVersion: null });
    members = err({ code: 'customers.group-not-found' });
    expect(await page(GROUP)).toEqual({ accountIds: [], nextAfter: B, groupVersion: null });
  });

  it('is, for a notification, who agreed to those and has a device', async () => {
    expect(await page(null, 'push')).toEqual({
      accountIds: [B, C],
      nextAfter: C,
      groupVersion: null,
    });
    members = ok({ accountIds: [C], archived: false, version: 4 });
    expect(await page(GROUP, 'push')).toEqual({ accountIds: [C], nextAfter: C, groupVersion: 4 });
    expect(asked).toEqual([{ groupId: GROUP, accountIds: [B, C] }]);
    reachable = null;
    await expect(page(null, 'push')).rejects.toThrow('devices');
  });

  it('fails when one of the two reads is refused', async () => {
    members = err({ code: 'access.unavailable' });
    await expect(page(GROUP)).rejects.toThrow('access.unavailable');
    agreed = err({ code: 'access.unavailable' });
    await expect(page(null)).rejects.toThrow('access.unavailable');
  });
});
