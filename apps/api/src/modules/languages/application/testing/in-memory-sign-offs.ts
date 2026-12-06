import { createHash } from 'node:crypto';
import { err, ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  isPdf,
  MAX_SIGN_OFF_FILE_BYTES,
  type SignOffFileRefusal,
  type SignOffFiles,
  type StoredSignOffFile,
} from '../ports/sign-off-files';
import type {
  LegalSignOffRecord,
  NativeReviewRecord,
  SignOffRepository,
} from '../ports/sign-off.repository';

/** {@link SignOffRepository} in memory, per Market; insert-only like the tables. */
export class InMemorySignOffs implements SignOffRepository {
  readonly legal = new Map<string, LegalSignOffRecord[]>();
  readonly native = new Map<string, NativeReviewRecord[]>();

  newestLegal(
    market: MarketContext,
    languageId: Id<'MarketLanguage'>,
  ): Promise<readonly LegalSignOffRecord[]> {
    const rows = (this.legal.get(market.marketId) ?? [])
      .filter((row) => row.languageId === languageId)
      .slice()
      .reverse();
    const newest = new Map<string, LegalSignOffRecord>();
    for (const row of rows) if (!newest.has(row.page)) newest.set(row.page, row);
    return Promise.resolve([...newest.values()]);
  }

  findLegal(market: MarketContext, id: Id<'LegalSignOff'>): Promise<LegalSignOffRecord | null> {
    return Promise.resolve(
      (this.legal.get(market.marketId) ?? []).find((row) => row.id === id) ?? null,
    );
  }

  addLegal(market: MarketContext, record: LegalSignOffRecord): Promise<void> {
    this.legal.set(market.marketId, [...(this.legal.get(market.marketId) ?? []), record]);
    return Promise.resolve();
  }

  nativeReview(
    market: MarketContext,
    languageId: Id<'MarketLanguage'>,
  ): Promise<NativeReviewRecord | null> {
    return Promise.resolve(
      (this.native.get(market.marketId) ?? []).find((row) => row.languageId === languageId) ?? null,
    );
  }

  addNativeReview(market: MarketContext, record: NativeReviewRecord): Promise<boolean> {
    const rows = this.native.get(market.marketId) ?? [];
    if (rows.some((row) => row.languageId === record.languageId)) return Promise.resolve(false);
    this.native.set(market.marketId, [...rows, record]);
    return Promise.resolve(true);
  }
}

/** {@link SignOffFiles} in memory: PDF and size checks like the real one, no scanner. */
export class InMemorySignOffFiles implements SignOffFiles {
  readonly objects = new Map<string, Buffer>();
  unavailable = false;

  store(
    market: MarketContext,
    signOffId: string,
    bytes: Buffer,
  ): Promise<Result<StoredSignOffFile, SignOffFileRefusal>> {
    if (bytes.length === 0 || !isPdf(bytes)) {
      return Promise.resolve(err({ code: 'file.unsupported-type' }));
    }
    if (bytes.length > MAX_SIGN_OFF_FILE_BYTES) {
      return Promise.resolve(err({ code: 'file.too-large' }));
    }
    if (this.unavailable) return Promise.resolve(err({ code: 'file.storage-unavailable' }));
    const key = `languages/legal-sign-offs/${market.marketId}/${signOffId}`;
    this.objects.set(key, bytes);
    return Promise.resolve(
      ok({ key, sha256: createHash('sha256').update(bytes).digest(), size: bytes.length }),
    );
  }

  read(key: string): Promise<Buffer | null> {
    return Promise.resolve(this.objects.get(key) ?? null);
  }
}
