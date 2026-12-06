import { createHash } from 'node:crypto';
import { err, ok } from '@mondapac/shared-kernel';
import type { MarketContext, Result } from '@mondapac/shared-kernel';
import type { MalwareScanner } from '../../../platform/malware/malware-scanner';
import {
  assertObjectKey,
  ObjectStoreUnavailableError,
  type ObjectStore,
} from '../../../platform/storage/object-store';
import {
  isPdf,
  MAX_SIGN_OFF_FILE_BYTES,
  type SignOffFileRefusal,
  type SignOffFiles,
  type StoredSignOffFile,
} from '../application/ports/sign-off-files';

/**
 * {@link SignOffFiles} on private object storage: `languages/legal-sign-offs/<Market>/<sign-off
 * id>`, a key built by code. A PDF only (by its first bytes), at most 5 MiB. With a scanner
 * configured it fails closed: only a clean verdict stores the file. The file is never shown in the
 * browser by the API: the download is an attachment.
 */
export class ObjectSignOffFiles implements SignOffFiles {
  constructor(
    private readonly store_: ObjectStore,
    private readonly scanner: MalwareScanner,
  ) {}

  async store(
    market: MarketContext,
    signOffId: string,
    bytes: Buffer,
  ): Promise<Result<StoredSignOffFile, SignOffFileRefusal>> {
    if (bytes.length === 0 || !isPdf(bytes)) return err({ code: 'file.unsupported-type' });
    if (bytes.length > MAX_SIGN_OFF_FILE_BYTES) return err({ code: 'file.too-large' });
    if (this.scanner.configured) {
      const verdict = await this.scanner.scan(bytes);
      if (verdict.status === 'infected') return err({ code: 'file.infected' });
      if (verdict.status !== 'clean') return err({ code: 'file.scan-unavailable' });
    }
    const key = `languages/legal-sign-offs/${market.marketId}/${signOffId}`;
    assertObjectKey(key);
    try {
      await this.store_.put(key, bytes);
    } catch (error) {
      if (error instanceof ObjectStoreUnavailableError) {
        return err({ code: 'file.storage-unavailable' });
      }
      throw error;
    }
    return ok({ key, sha256: createHash('sha256').update(bytes).digest(), size: bytes.length });
  }

  read(key: string): Promise<Buffer | null> {
    assertObjectKey(key);
    return this.store_.get(key);
  }
}
