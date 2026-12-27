import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { fieldLabel } from '../../../platform/subject-keys/labels';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type { InvoicePartiesCipher } from '../application/ports/invoicing';
import type { InvoiceParties } from '../domain/invoice';

/** The label the sealed names of an invoice are bound to. */
export const INVOICE_PARTIES_LABEL = fieldLabel('ordering.invoice.parties');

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

  async seal(market: MarketContext, invoiceId: Id<'Invoice'>, parties: InvoiceParties) {
    const { seller, buyerName } = parties;
    await this.keys.createKey(market, invoiceId);
    const sealed = await this.keys.encrypt(
      market,
      invoiceId,
      INVOICE_PARTIES_LABEL,
      JSON.stringify({
        seller: {
          legalName: seller.legalName,
          storeName: seller.storeName,
          taxNumber: seller.taxNumber,
        },
        buyerName,
      }),
    );
    if (!sealed.ok) throw new Error('invoice: a new key cannot be destroyed');
    return sealed.value;
  }

  async open(market: MarketContext, invoiceId: Id<'Invoice'>, sealed: string) {
    const opened = await this.keys.decrypt(market, invoiceId, INVOICE_PARTIES_LABEL, sealed);
    return opened.ok ? invoicePartiesFromJson(opened.value) : null;
  }
}
