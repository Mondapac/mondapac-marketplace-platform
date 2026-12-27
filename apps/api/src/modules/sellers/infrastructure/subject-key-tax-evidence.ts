import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { DocumentVault } from '../../../platform/documents/document-vault';
import type { ObjectStore } from '../../../platform/storage/object-store';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type { SellerKeyDestroyed } from '../application/ports/seller-file-cipher';
import type { TaxEvidenceVault, VaultedTaxEvidence } from '../application/ports/tax-evidence';
import type { SealedTaxReason, TaxReasonCipher } from '../application/ports/tax-registration.store';
import { TAX_EVIDENCE_DATA_KEY_LABEL, TAX_REGISTRATION_REASON_LABEL } from './seller-file-labels';

/** Built by code; the CHECK `tax_evidence_files_object_key_check` repeats it. */
export const taxEvidenceObjectKey = (sellerId: Id<'Seller'>, id: Id<'TaxEvidenceFile'>): string =>
  `sellers/tax-evidence/${sellerId}/${id}`;

/**
 * {@link TaxEvidenceVault} on the platform's {@link DocumentVault}; the subject is the seller, so
 * destroying the seller's key makes every file unreadable.
 */
export class SubjectKeyTaxEvidenceVault implements TaxEvidenceVault {
  readonly #vault: DocumentVault;

  constructor(store: ObjectStore, keys: SubjectKeyService) {
    this.#vault = new DocumentVault(store, keys, TAX_EVIDENCE_DATA_KEY_LABEL);
  }

  seal(market: MarketContext, sellerId: Id<'Seller'>, id: Id<'TaxEvidenceFile'>, plain: Buffer) {
    return this.#vault.seal(market, sellerId, taxEvidenceObjectKey(sellerId, id), plain);
  }

  put(objectKey: string, stored: Buffer): Promise<void> {
    return this.#vault.put(objectKey, stored);
  }

  open(market: MarketContext, sellerId: Id<'Seller'>, file: VaultedTaxEvidence) {
    return this.#vault.open(market, sellerId, file);
  }

  discard(objectKey: string): Promise<void> {
    return this.#vault.discard(objectKey);
  }
}

/** {@link TaxReasonCipher} on the platform `SubjectKeyService`; the subject is the seller id. */
export class SubjectKeyTaxReasonCipher implements TaxReasonCipher {
  constructor(private readonly keys: SubjectKeyService) {}

  async seal(market: MarketContext, sellerId: Id<'Seller'>, reason: string) {
    const sealed = await this.keys.encrypt(market, sellerId, TAX_REGISTRATION_REASON_LABEL, reason);
    return sealed as Result<SealedTaxReason, SellerKeyDestroyed>;
  }

  open(market: MarketContext, sellerId: Id<'Seller'>, sealed: SealedTaxReason) {
    return this.keys.decrypt(market, sellerId, TAX_REGISTRATION_REASON_LABEL, sealed);
  }
}
