import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PreviewSurface } from '../../domain/preview';
import type {
  PreviewSessionRecord,
  PreviewSessionRepository,
} from '../ports/preview-session.repository';

interface Row {
  readonly marketId: string;
  record: PreviewSessionRecord;
  readonly tokenHash: string;
  cookieHash: string | null;
}

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** {@link PreviewSessionRepository} in memory, with the same conditions as the Prisma one. */
export class InMemoryPreviewSessions implements PreviewSessionRepository {
  readonly rows: Row[] = [];

  add(market: MarketContext, record: PreviewSessionRecord, tokenHash: Uint8Array): Promise<void> {
    if (tokenHash.length !== 32) throw new RangeError('a 32-byte hash');
    this.rows.push({
      marketId: market.marketId,
      record,
      tokenHash: hex(tokenHash),
      cookieHash: null,
    });
    return Promise.resolve();
  }

  redeem(
    market: MarketContext,
    surface: PreviewSurface,
    tokenHash: Uint8Array,
    cookieHash: Uint8Array,
    at: Temporal.Instant,
  ): Promise<PreviewSessionRecord | null> {
    const row = this.rows.find(
      (r) =>
        r.marketId === market.marketId &&
        r.record.surface === surface &&
        r.tokenHash === hex(tokenHash) &&
        r.record.redeemedAt === null &&
        r.record.endedAt === null &&
        Temporal.Instant.compare(r.record.expiresAt, at) > 0,
    );
    if (row === undefined) return Promise.resolve(null);
    row.cookieHash = hex(cookieHash);
    row.record = { ...row.record, redeemedAt: at };
    return Promise.resolve(row.record);
  }

  findLive(
    market: MarketContext,
    surface: PreviewSurface,
    cookieHash: Uint8Array,
    at: Temporal.Instant,
  ): Promise<PreviewSessionRecord | null> {
    const row = this.rows.find(
      (r) =>
        r.marketId === market.marketId &&
        r.record.surface === surface &&
        r.cookieHash === hex(cookieHash) &&
        r.record.redeemedAt !== null &&
        r.record.endedAt === null &&
        Temporal.Instant.compare(r.record.expiresAt, at) > 0,
    );
    return Promise.resolve(row?.record ?? null);
  }

  end(
    market: MarketContext,
    surface: PreviewSurface,
    cookieHash: Uint8Array,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const row = this.rows.find(
      (r) =>
        r.marketId === market.marketId &&
        r.record.surface === surface &&
        r.cookieHash === hex(cookieHash) &&
        r.record.endedAt === null,
    );
    if (row === undefined) return Promise.resolve(false);
    row.record = { ...row.record, endedAt: at };
    return Promise.resolve(true);
  }
}
