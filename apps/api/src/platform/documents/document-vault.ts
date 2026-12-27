import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { err, ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { ObjectStore } from '../storage/object-store';
import type { FieldLabel } from '../subject-keys/labels';
import type { SubjectKeyDestroyed, SubjectKeyService } from '../subject-keys/subject-key-service';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface VaultedDocument {
  readonly objectKey: string;
  readonly dataKeyEnvelope: string;
  readonly storedSha256: Uint8Array;
}

/**
 * Evidence papers on private object storage (ADR-0073 decision 10.4): each file has a random
 * AES-256-GCM key, wrapped under a subject's key and bound to `label`; the stored object is
 * `nonce | tag | ciphertext` and its object key is the authenticated data. Destroying the subject's
 * key makes every file of it unreadable. The owning module builds the object key.
 */
export class DocumentVault {
  constructor(
    private readonly store: ObjectStore,
    private readonly keys: SubjectKeyService,
    private readonly label: FieldLabel,
  ) {}

  /** Encrypts the file; nothing is stored yet, so that its row can come first. */
  async seal(
    market: MarketContext,
    subject: Id,
    objectKey: string,
    plain: Buffer,
  ): Promise<Result<VaultedDocument & { readonly stored: Buffer }, SubjectKeyDestroyed>> {
    const dataKey = randomBytes(KEY_BYTES);
    try {
      const wrapped = await this.keys.encrypt(
        market,
        subject,
        this.label,
        dataKey.toString('base64'),
      );
      if (!wrapped.ok) return err(wrapped.error);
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

  /** Null when the object is gone; throws when its bytes are not the ones that were stored. */
  async open(
    market: MarketContext,
    subject: Id,
    file: VaultedDocument,
  ): Promise<Result<Buffer | null, SubjectKeyDestroyed>> {
    const stored = await this.store.get(file.objectKey);
    if (stored === null) return ok(null);
    const hash = createHash('sha256').update(stored).digest();
    if (!hash.equals(Buffer.from(file.storedSha256)) || stored.length < IV_BYTES + TAG_BYTES) {
      throw new Error('document vault: the stored bytes do not match their hash');
    }
    const unwrapped = await this.keys.decrypt(market, subject, this.label, file.dataKeyEnvelope);
    if (!unwrapped.ok) return err(unwrapped.error);
    const dataKey = Buffer.from(unwrapped.value, 'base64');
    try {
      const decipher = createDecipheriv('aes-256-gcm', dataKey, stored.subarray(0, IV_BYTES), {
        authTagLength: TAG_BYTES,
      });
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
