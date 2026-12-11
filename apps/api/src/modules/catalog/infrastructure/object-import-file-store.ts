import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { ObjectStore } from '../../../platform/storage/object-store';
import type { ImportFileStore } from '../application/ports/import-file-store';
import { IMPORT_PHOTO_ROOT } from './object-import-photo-store';

const FILE_ROOT = 'catalog/imports/';
const LIST_PAGE = 200;

/**
 * {@link ImportFileStore} over the platform's private object store (ADR-0016). The key is
 * `catalog/imports/<MARKET>/<job id>`: built from ids only, so a file name or any request text can
 * never reach a path; the store's own key check refuses anything else.
 */
export class ObjectImportFileStore implements ImportFileStore {
  constructor(private readonly store: ObjectStore) {}

  keyOf(market: MarketContext, id: Id<'PlatformImport'> | Id<'SellerImport'>): string {
    return `catalog/imports/${market.marketId}/${id}`;
  }

  put(key: string, bytes: Buffer): Promise<void> {
    return this.store.put(key, bytes);
  }

  get(key: string): Promise<Buffer | null> {
    return this.store.get(key);
  }

  /**
   * Removes the file and, with it, every picture the job's photo step staged (photo studio phase
   * 3h): they live under `catalog/import-photos/<MARKET>/<job id>/`, so the discard, the replace
   * of a check and the purge need no second call.
   */
  async delete(key: string): Promise<void> {
    await this.store.delete(key);
    if (!key.startsWith(FILE_ROOT)) return;
    const folder = `${IMPORT_PHOTO_ROOT}/${key.slice(FILE_ROOT.length)}`;
    let after: string | null = null;
    for (;;) {
      const page = await this.store.list(folder, { after, limit: LIST_PAGE });
      for (const object of page.objects) await this.store.delete(object.key);
      if (page.next === null) return;
      after = page.next;
    }
  }
}
