import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { SellersFacade } from '../../sellers';
import type { SettingsFacade } from '../../settings';
import type {
  CommissionDocumentPeople,
  CommissionReturnedRule,
  SellerIdentityAccess,
} from '../application/ports/commission-documents';

/** {@link CommissionReturnedRule} on the law and tax rule `commission-returned` (ADR-0076). */
export class SettingsCommissionReturnedRule implements CommissionReturnedRule {
  constructor(private readonly settings: Pick<SettingsFacade, 'lawRule'>) {}

  async inForce(context: CallContext) {
    const rule = await this.settings.lawRule(context, 'commission-returned');
    if (!rule.ok) throw new Error('the rule for returned commission cannot be read');
    if (rule.value === null) throw new Error('the Market has no rule for returned commission');
    return { ...rule.value.values, versionId: rule.value.versionId };
  }
}

/** {@link CommissionDocumentPeople}: Business details, and sellers' audited `invoiceIdentity`. */
export class FacadeCommissionDocumentPeople implements CommissionDocumentPeople {
  constructor(
    private readonly settings: Pick<SettingsFacade, 'invoiceIssuer'>,
    private readonly sellers: Pick<SellersFacade, 'invoiceIdentity'>,
  ) {}

  async issuer(context: CallContext) {
    const read = await this.settings.invoiceIssuer(context);
    if (!read.ok) throw new Error(`settings.invoiceIssuer: ${read.error.code}`);
    return read.value;
  }

  async seller(context: CallContext, sellerId: Id<'Seller'>, sellerOrderId: Id<'SellerOrder'>) {
    const read = await this.sellers.invoiceIdentity(context, { sellerId, sellerOrderId });
    if (!read.ok) {
      if (read.error.code === 'seller.details-not-found') return null;
      throw new Error(`sellers.invoiceIdentity: ${read.error.code}`);
    }
    return { legalName: read.value.legalName, businessNumber: read.value.identifier };
  }
}

/** {@link SellerIdentityAccess} by the read of `sellers` that asks its own key and writes the audit row. */
export class FacadeSellerIdentityAccess implements SellerIdentityAccess {
  constructor(private readonly sellers: Pick<SellersFacade, 'reviewerBusinessDetails'>) {}

  async mayShow(context: CallContext, sellerId: Id<'Seller'>) {
    try {
      return (await this.sellers.reviewerBusinessDetails(context, sellerId)).ok;
    } catch {
      return false;
    }
  }
}
