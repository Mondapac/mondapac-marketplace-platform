import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { fieldLabel } from '../../../platform/subject-keys/labels';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type { InvoicePartiesCipher } from '../application/ports/invoicing';
import type { InvoiceFacts, InvoiceParties } from '../domain/invoice';

/** The label the sealed names of an invoice are bound to. */
export const INVOICE_PARTIES_LABEL = fieldLabel('ordering.invoice.parties');

/** The label the sealed facts of an open task are bound to. */
export const INVOICE_FACTS_LABEL = fieldLabel('ordering.invoice-task.facts');

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** Reads back sealed names. Only the issuing wrote them: a bad shape means damage, so it throws. */
export function invoicePartiesFromJson(json: string): InvoiceParties {
  // Never the parse error or the value: either would quote a name.
  const damaged = () => new Error('ordering.stored-invoice-parties-invalid');
  let value: Partial<Record<string, unknown>> | null;
  try {
    value = JSON.parse(json) as Partial<Record<string, unknown>> | null;
  } catch {
    throw damaged();
  }
  const seller = value?.seller as Partial<Record<string, unknown>> | null | undefined;
  const taxNumber = seller?.taxNumber as Partial<Record<string, unknown>> | null | undefined;
  const buyerName = value?.buyerName;
  if (
    !isText(seller?.legalName) ||
    !isText(seller.storeName) ||
    taxNumber === undefined ||
    !(buyerName === null || isText(buyerName))
  ) {
    throw damaged();
  }
  const { legalName, storeName } = seller;
  if (taxNumber === null) return { seller: { legalName, storeName, taxNumber: null }, buyerName };
  if (!isText(taxNumber.scheme) || !isText(taxNumber.number)) throw damaged();
  const { scheme, number } = taxNumber;
  return { seller: { legalName, storeName, taxNumber: { scheme, number } }, buyerName };
}

/**
 * {@link InvoicePartiesCipher} on the platform's subject keys: the subject is the invoice, never the
 * buyer or the seller, whose erasure must not touch a tax record.
 */
export class SubjectKeyInvoicePartiesCipher implements InvoicePartiesCipher {
  constructor(private readonly keys: SubjectKeyService) {}

  async createKey(market: MarketContext, invoiceId: Id<'Invoice'>) {
    await this.keys.createKey(market, invoiceId);
  }

  sealFacts(market: MarketContext, invoiceId: Id<'Invoice'>, facts: InvoiceFacts) {
    return this.encrypt(market, invoiceId, INVOICE_FACTS_LABEL, facts);
  }

  async openFacts(market: MarketContext, invoiceId: Id<'Invoice'>, sealed: string) {
    const opened = await this.keys.decrypt(market, invoiceId, INVOICE_FACTS_LABEL, sealed);
    if (!opened.ok) throw new Error('invoice: the key of an open task is never destroyed');
    // Only the planning wrote it, and the cipher proves that nobody changed it.
    return JSON.parse(opened.value) as InvoiceFacts;
  }

  seal(market: MarketContext, invoiceId: Id<'Invoice'>, parties: InvoiceParties) {
    const { seller, buyerName } = parties;
    const { legalName, storeName, taxNumber } = seller;
    return this.encrypt(market, invoiceId, INVOICE_PARTIES_LABEL, {
      seller: { legalName, storeName, taxNumber },
      buyerName,
    });
  }

  async open(market: MarketContext, invoiceId: Id<'Invoice'>, sealed: string) {
    const opened = await this.keys.decrypt(market, invoiceId, INVOICE_PARTIES_LABEL, sealed);
    return opened.ok ? invoicePartiesFromJson(opened.value) : null;
  }

  private async encrypt(
    market: MarketContext,
    invoiceId: Id<'Invoice'>,
    label: ReturnType<typeof fieldLabel>,
    value: unknown,
  ): Promise<string> {
    const sealed = await this.keys.encrypt(market, invoiceId, label, JSON.stringify(value));
    if (!sealed.ok) throw new Error('invoice: its key is destroyed only after the retention');
    return sealed.value;
  }
}
