import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { SellersFacade } from '../../sellers';
import type { SettingsFacade } from '../../settings';
import type { InvoiceLimits, InvoicePeople } from '../application/ports/invoicing';
import type { InvoiceParties } from '../domain/invoice';

/** {@link InvoiceLimits} on the law and tax rule `invoice-limits` (ADR-0076). */
export class FacadeInvoiceLimits implements InvoiceLimits {
  constructor(private readonly settings: Pick<SettingsFacade, 'lawRule'>) {}

  async buyerNamedFrom(context: CallContext): Promise<bigint | null> {
    const rule = await this.settings.lawRule(context, 'invoice-limits');
    if (!rule.ok) throw new Error('the invoice limits cannot be read');
    return rule.value === null ? null : BigInt(rule.value.values.buyerDetailsMinor);
  }
}

/**
 * {@link InvoicePeople} through sellers' `invoiceIdentity` (audited), identity's `customerNameOf` and, for
 * an admin who reads, sellers' `reviewerBusinessDetails`, which asks its own key and writes the audit row.
 */
export class FacadeInvoicePeople implements InvoicePeople {
  constructor(
    private readonly sellers: Pick<SellersFacade, 'invoiceIdentity' | 'reviewerBusinessDetails'>,
    private readonly identity: Pick<IdentityFacade, 'customerNameOf'>,
  ) {}

  async sellerOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<InvoiceParties['seller'] | null> {
    const read = await this.sellers.invoiceIdentity(context, { sellerId, sellerOrderId });
    if (!read.ok) {
      if (read.error.code === 'seller.details-not-found') return null;
      throw new Error(`sellers.invoiceIdentity: ${read.error.code}`);
    }
    const { legalName, storeName, identifier } = read.value;
    return { legalName, storeName, taxNumber: identifier };
  }

  async buyerNameOf(context: CallContext, accountId: Id<'Account'>): Promise<string | null> {
    const read = await this.identity.customerNameOf(context, accountId);
    if (!read.ok) throw new Error(`identity.customerNameOf: ${read.error.code}`);
    return read.value;
  }

  async maySeeSeller(context: CallContext, sellerId: Id<'Seller'>): Promise<boolean> {
    try {
      return (await this.sellers.reviewerBusinessDetails(context, sellerId)).ok;
    } catch {
      return false;
    }
  }
}
