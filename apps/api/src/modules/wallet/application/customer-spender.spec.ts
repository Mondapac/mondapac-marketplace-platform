import { parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { spendingCustomer } from './customer-spender';

const parsed = parseId<'Account'>('01990000-0000-7000-8000-0000000000c1');
if (!parsed.ok) throw new Error('bad id');
const ACCOUNT: Id<'Account'> = parsed.value;

// The gate lets only contexts of its own through, so the acting-as marker is tested here.
const as = (actor: object) => ({ actor }) as unknown as CallContext;
const customer = { kind: 'authenticated', population: 'customer', accountId: ACCOUNT };

describe('spendingCustomer', () => {
  it('is the account of a customer session', () => {
    expect(spendingCustomer(as(customer))).toBe(ACCOUNT);
    expect(spendingCustomer(as({ ...customer, actingAs: null }))).toBe(ACCOUNT);
  });

  it.each([
    ['an admin acting as the customer', { ...customer, actingAs: { adminAccountId: ACCOUNT } }],
    ['an unknown marker', { ...customer, actingAs: false }],
    ['an admin', { ...customer, population: 'admin' }],
    ['a seller', { ...customer, population: 'seller' }],
    ['the system', { kind: 'system' }],
    ['nobody', { kind: 'anonymous' }],
  ])('is nobody for %s', (_name, actor) => {
    expect(spendingCustomer(as(actor))).toBeNull();
  });
});
