import { err, ok } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import { FacadeInvoiceLimits, FacadeInvoicePeople } from './facade-invoice-facts';
import { TopicsInvoiceGate } from './topics-invoice-gate';

// The two locks of invoices and the facts they are issued from: a "no" is an answer, a fault throws.

const context = testCallContext(testMarketContext('AU', 'default'), 'system');
const SELLER = '01990000-0000-7000-8000-0000000000a1' as Id<'Seller'>;
const ORDER = '01990000-0000-7000-8000-0000000000a2' as Id<'SellerOrder'>;
const BUYER = '01990000-0000-7000-8000-0000000000a3' as Id<'Account'>;

describe('TopicsInvoiceGate', () => {
  it.each([
    [true, true, true],
    [true, false, false],
    [false, true, false],
    [false, false, false],
  ])('switch %s, topic %s: open %s', async (enabled, topic, open) => {
    const topics = new FakeTaxTopics(topic ? ['tax-invoice'] : ['adjustment-document']);
    const gate = new TopicsInvoiceGate({ invoicesEnabled: () => enabled }, topics);
    expect(await gate.isOpen(context)).toBe(open);
  });

  it('opens the notes of refunds with their own topic and the same switch', async () => {
    const open = (enabled: boolean, topic: 'tax-invoice' | 'adjustment-document') =>
      new TopicsInvoiceGate(
        { invoicesEnabled: () => enabled },
        new FakeTaxTopics([topic]),
      ).notesAreOpen(context);
    expect(await open(true, 'adjustment-document')).toBe(true);
    expect(await open(true, 'tax-invoice')).toBe(false);
    expect(await open(false, 'adjustment-document')).toBe(false);
  });

  it('throws when the topic cannot be read', async () => {
    const tax = new FakeTaxTopics();
    tax.down = true;
    const gate = new TopicsInvoiceGate({ invoicesEnabled: () => true }, tax);
    await expect(gate.isOpen(context)).rejects.toThrow();
    await expect(gate.notesAreOpen(context)).rejects.toThrow();
  });
});

describe('FacadeInvoiceLimits', () => {
  const limits = (answer: unknown) =>
    new FacadeInvoiceLimits({ lawRule: () => Promise.resolve(answer) } as never);

  it('takes the limit of the rule in force', async () => {
    const rule = ok({ values: { requiredMinor: 8_250, buyerDetailsMinor: 100_000 } });
    expect(await limits(rule).buyerNamedFrom(context)).toBe(100_000n);
  });

  it('has no value of its own: null without a rule, and a fault throws', async () => {
    expect(await limits(ok(null)).buyerNamedFrom(context)).toBeNull();
    await expect(
      limits(err({ code: 'settings.unavailable' })).buyerNamedFrom(context),
    ).rejects.toThrow();
  });
});

describe('FacadeInvoicePeople', () => {
  const people = (seller: unknown, buyer: unknown = ok(null)) =>
    new FacadeInvoicePeople(
      { invoiceIdentity: () => Promise.resolve(seller) } as never,
      { customerNameOf: () => Promise.resolve(buyer) } as never,
    );

  it('answers the seller, null without approved details, and throws on a fault', async () => {
    const identifier = { scheme: 'abn', number: '51 824 753 556' };
    const found = ok({ sellerId: SELLER, legalName: 'L', storeName: 'S', identifier });
    expect(await people(found).sellerOf(context, SELLER, ORDER)).toEqual({
      legalName: 'L',
      storeName: 'S',
      taxNumber: identifier,
    });
    const none = err({ code: 'seller.details-not-found' });
    expect(await people(none).sellerOf(context, SELLER, ORDER)).toBeNull();
    await expect(
      people(err({ code: 'seller.unavailable' })).sellerOf(context, SELLER, ORDER),
    ).rejects.toThrow('seller.unavailable');
  });

  it('answers the name of the account, and throws on a fault', async () => {
    expect(await people(null, ok('Maryam')).buyerNameOf(context, BUYER)).toBe('Maryam');
    await expect(
      people(null, err({ code: 'access.denied' })).buyerNameOf(context, BUYER),
    ).rejects.toThrow('access.denied');
  });

  it('lets an admin see the seller only on a yes of sellers, which audits it, and not on a fault', async () => {
    const asked: unknown[] = [];
    const mayOn = (answer: () => Promise<unknown>) =>
      new FacadeInvoicePeople(
        {
          reviewerBusinessDetails: (...input: unknown[]) => {
            asked.push(input);
            return answer();
          },
        } as never,
        {} as never,
      ).maySeeSeller(context, SELLER);
    expect(await mayOn(() => Promise.resolve(ok({})))).toBe(true);
    expect(asked).toEqual([[context, SELLER]]);
    expect(await mayOn(() => Promise.resolve(err({ code: 'access.denied' })))).toBe(false);
    expect(await mayOn(() => Promise.resolve(err({ code: 'sellers.unavailable' })))).toBe(false);
    expect(await mayOn(() => Promise.reject(new Error('down')))).toBe(false);
  });
});
