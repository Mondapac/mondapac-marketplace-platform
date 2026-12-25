import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { err, ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { ObjectStore } from '../../../platform/storage/object-store';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type { SellerKeyDestroyed } from '../application/ports/seller-file-cipher';
import type { TaxEvidenceVault, VaultedTaxEvidence } from '../application/ports/tax-evidence';
import type { SealedTaxReason, TaxReasonCipher } from '../application/ports/tax-registration.store';
import { TAX_EVIDENCE_DATA_KEY_LABEL, TAX_REGISTRATION_REASON_LABEL } from './seller-file-labels';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Built by code; the CHECK `tax_evidence_files_object_key_check` repeats it. */
export const taxEvidenceObjectKey = (sellerId: Id<'Seller'>, id: Id<'TaxEvidenceFile'>): string =>
  `sellers/tax-evidence/${sellerId}/${id}`;

/**
 * {@link TaxEvidenceVault} on private object storage, as certification keeps its documents: each
 * file has a random AES-256-GCM key, wrapped under the seller's subject key, the stored object is
 * `nonce | tag | ciphertext` and its key is the authenticated data. Destroying the seller's key makes
 * every file unreadable.
 */
export class SubjectKeyTaxEvidenceVault implements TaxEvidenceVault {
  constructor(
    private readonly store: ObjectStore,
    private readonly keys: SubjectKeyService,
  ) {}

  async seal(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'TaxEvidenceFile'>,
    plain: Buffer,
  ): Promise<Result<VaultedTaxEvidence & { readonly stored: Buffer }, SellerKeyDestroyed>> {
    const dataKey = randomBytes(KEY_BYTES);
    try {
      const wrapped = await this.keys.encrypt(
        market,
        sellerId,
        TAX_EVIDENCE_DATA_KEY_LABEL,
        dataKey.toString('base64'),
      );
      if (!wrapped.ok) return err(wrapped.error);
      const objectKey = taxEvidenceObjectKey(sellerId, id);
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
      cipher.setAAD(Buffer.from(objectKey, 'utf8'));
      const body = Buffer.concat([cipher.update(plain), cipher.final()]);
      const stored = Buffer.concat([iv, cipher.getAuthTag(), body]);
      return ok({
        objectKey,
        dataKeyEnvelope: wrapped.value,
        storedSha256: createHash('sha256').update(stored).digest(),
        stored,
      });
    } finally {
      dataKey.fill(0);
    }
  }

  put(objectKey: string, stored: Buffer): Promise<void> {
    return this.store.put(objectKey, stored);
  }

  async open(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    file: VaultedTaxEvidence,
  ): Promise<Result<Buffer | null, SellerKeyDestroyed>> {
    const stored = await this.store.get(file.objectKey);
    if (stored === null) return ok(null);
    const hash = createHash('sha256').update(stored).digest();
    if (!hash.equals(Buffer.from(file.storedSha256)) || stored.length < IV_BYTES + TAG_BYTES) {
      throw new Error('tax evidence: the stored bytes do not match their hash');
    }
    const unwrapped = await this.keys.decrypt(
      market,
      sellerId,
      TAX_EVIDENCE_DATA_KEY_LABEL,
      file.dataKeyEnvelope,
    );
    if (!unwrapped.ok) return err(unwrapped.error);
    const dataKey = Buffer.from(unwrapped.value, 'base64');
    try {
      const decipher = createDecipheriv('aes-256-gcm', dataKey, stored.subarray(0, IV_BYTES));
      decipher.setAAD(Buffer.from(file.objectKey, 'utf8'));
      decipher.setAuthTag(stored.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return ok(
        Buffer.concat([decipher.update(stored.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]),
      );
    } finally {
      dataKey.fill(0);
    }
  }

  discard(objectKey: string): Promise<void> {
    return this.store.delete(objectKey);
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
