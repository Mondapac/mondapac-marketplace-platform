import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import { FacadeCustomerAccounts } from './facade-customer-accounts';

const context = {} as CallContext;
const account = 'account' as Id<'Account'>;
const accounts = (customerAccountExists: () => Promise<unknown>) =>
  new FacadeCustomerAccounts({ customerAccountExists } as unknown as IdentityFacade);

describe('whether an account is still there', () => {
  it.each([
    ['there', { ok: true, value: { exists: true } }],
    ['erased', { ok: true, value: { exists: false } }],
    ['unknown', { ok: false, error: { code: 'access.unavailable' } }],
  ])('is %s', async (expected, answer) => {
    const read = accounts(() => Promise.resolve(answer));
    expect(await read.isStillThere(context, account)).toBe(expected);
  });

  it('is unknown when the read breaks', async () => {
    const read = accounts(() => Promise.reject(new Error('down')));
    expect(await read.isStillThere(context, account)).toBe('unknown');
  });
});

describe('whether an account is still there, for an admin', () => {
  const asked = (customerAccountErased: () => Promise<unknown>) =>
    new FacadeCustomerAccounts({ customerAccountErased } as unknown as IdentityFacade);

  it.each([
    ['there', { ok: true, value: false }],
    ['erased', { ok: true, value: true }],
    ['unknown', { ok: false, error: { code: 'access.unavailable' } }],
  ])('is %s', async (expected, answer) => {
    const read = asked(() => Promise.resolve(answer));
    expect(await read.isStillThereForAdmin(context, account)).toBe(expected);
  });

  it('is unknown when the read breaks', async () => {
    const read = asked(() => Promise.reject(new Error('down')));
    expect(await read.isStillThereForAdmin(context, account)).toBe('unknown');
  });
});
