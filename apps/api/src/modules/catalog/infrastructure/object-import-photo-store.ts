import { createHash } from 'node:crypto';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { ObjectStore } from '../../../platform/storage/object-store';
import type { ImportPhotoStore } from '../application/ports/platform-import-photo.repository';

/**
 * Where the pictures of an import's photo step wait (ADR-0016): `catalog/import-photos/<MARKET>/<job id>/<sha-256 of the name>`.
 * Ids and a hash only, so a file name can never reach a path. {@link ObjectImportFileStore.delete}
 * removes the whole folder of a job with its file.
 */
export const IMPORT_PHOTO_ROOT = 'catalog/import-photos';

export function importPhotoKey(
  market: MarketContext,
  id: Id<'PlatformImport'>,
  nameKey: string,
): string {
  const hash = createHash('sha256').update(nameKey, 'utf8').digest('hex');
  return `${IMPORT_PHOTO_ROOT}/${market.marketId}/${id}/${hash}`;
}

export class ObjectImportPhotoStore implements ImportPhotoStore {
  constructor(private readonly store: ObjectStore) {}

  put(
    market: MarketContext,
    id: Id<'PlatformImport'>,
    nameKey: string,
    bytes: Buffer,
  ): Promise<void> {
    return this.store.put(importPhotoKey(market, id, nameKey), bytes);
  }

  get(market: MarketContext, id: Id<'PlatformImport'>, nameKey: string): Promise<Buffer | null> {
    return this.store.get(importPhotoKey(market, id, nameKey));
  }

  delete(market: MarketContext, id: Id<'PlatformImport'>, nameKey: string): Promise<void> {
    return this.store.delete(importPhotoKey(market, id, nameKey));
  }
}
