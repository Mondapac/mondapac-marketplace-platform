import type { CallContext, Id } from '@mondapac/shared-kernel';
import { FacadeSettledAdmins } from './facade-settled-admins';

const context = {} as CallContext;
const account = 'account' as Id<'Account'>;
const refused = { ok: false, error: { code: 'access.unavailable' } };
const on = (answer: () => Promise<unknown>) => {
  const identity = { settledPlatformAdmins: answer, adminAccountSettled: answer };
  return new FacadeSettledAdmins(
    identity as unknown as ConstructorParameters<typeof FacadeSettledAdmins>[0],
  );
};

describe('the two admins of a coupon above a limit, as identity tells them', () => {
  it('passes the answers on', async () => {
    const approvers = on(() => Promise.resolve({ ok: true, value: [account] }));
    expect(await approvers.approvers(context)).toEqual([account]);
    for (const value of [true, false]) {
      const requester = on(() => Promise.resolve({ ok: true, value }));
      expect(await requester.isRequesterSettled(context, account)).toBe(value);
    }
  });

  it.each([
    ['refused', () => Promise.resolve(refused)],
    ['broken', () => Promise.reject(new Error('down'))],
  ])('knows nothing when the read is %s', async (_name, answer) => {
    expect(await on(answer).approvers(context)).toBeNull();
    expect(await on(answer).isRequesterSettled(context, account)).toBeNull();
  });
});
