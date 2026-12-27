import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type { InvoiceParties } from '../domain/invoice';
import {
  invoicePartiesFromJson,
  SubjectKeyInvoicePartiesCipher,
} from './subject-key-invoice-parties-cipher';

// The names on an invoice are sealed under a key of the invoice itself: erasing the buyer's or the
// seller's key never touches them. The round trip on real keys: test/db/ordering-invoices.db-spec.ts.

const INVOICE = '01990000-0000-7000-8000-0000000000a1' as Id<'Invoice'>;
const PARTIES: InvoiceParties = {
  seller: {
    legalName: 'Al Noor Pty Ltd',
    storeName: 'Al Noor',
    taxNumber: { scheme: 'abn', number: '51 824 753 556' },
  },
  buyerName: 'Maryam Rahimi',
};
const market = testMarketContext('AU', 'default');

describe('SubjectKeyInvoicePartiesCipher', () => {
  const calls: string[] = [];
  let destroyed = false;
  const keys = {
    createKey: (_m: unknown, subject: string) => {
      calls.push(`create ${subject}`);
      return Promise.resolve();
    },
    encrypt: (_m: unknown, subject: string, label: string, plain: string) => {
      calls.push(`encrypt ${subject} ${label}`);
      return Promise.resolve({ ok: true, value: plain });
    },
    decrypt: (_m: unknown, subject: string, label: string, cipher: string) => {
      calls.push(`decrypt ${subject} ${label}`);
      return Promise.resolve(
        destroyed
          ? { ok: false, error: { code: 'subject-key.destroyed' } }
          : { ok: true, value: cipher },
      );
    },
  } as unknown as SubjectKeyService;
  const cipher = new SubjectKeyInvoicePartiesCipher(keys);

  it('seals the facts of the task and the names under the key of the invoice', async () => {
    await cipher.createKey(market, INVOICE);
    const facts = { items: [], buyerName: 'Maryam Rahimi' };
    const kept = await cipher.sealFacts(market, INVOICE, facts);
    expect(await cipher.openFacts(market, INVOICE, kept)).toEqual(facts);
    const sealed = await cipher.seal(market, INVOICE, PARTIES);
    expect(await cipher.open(market, INVOICE, sealed)).toEqual(PARTIES);
    destroyed = true;
    // Null for an issued invoice; an open task without its key is a fault.
    expect(await cipher.open(market, INVOICE, sealed)).toBeNull();
    await expect(cipher.openFacts(market, INVOICE, kept)).rejects.toThrow();
    expect(calls).toEqual([
      `create ${INVOICE}`,
      `encrypt ${INVOICE} ordering.invoice-task.facts`,
      `decrypt ${INVOICE} ordering.invoice-task.facts`,
      `encrypt ${INVOICE} ordering.invoice.parties`,
      `decrypt ${INVOICE} ordering.invoice.parties`,
      `decrypt ${INVOICE} ordering.invoice.parties`,
      `decrypt ${INVOICE} ordering.invoice-task.facts`,
    ]);
  });

  it('reads a seller without a tax number and a buyer who is not named', () => {
    const plain = { seller: { ...PARTIES.seller, taxNumber: null }, buyerName: null };
    expect(invoicePartiesFromJson(JSON.stringify(plain))).toEqual(plain);
  });

  it.each([
    'not json',
    'null',
    '{}',
    JSON.stringify({ ...PARTIES, buyerName: '' }),
    JSON.stringify({ ...PARTIES, seller: { ...PARTIES.seller, legalName: '' } }),
    JSON.stringify({ ...PARTIES, seller: { ...PARTIES.seller, taxNumber: { scheme: 'abn' } } }),
  ])('refuses a damaged value without quoting it: %s', (json) => {
    expect(() => invoicePartiesFromJson(json)).toThrow('ordering.stored-invoice-parties-invalid');
  });
});
