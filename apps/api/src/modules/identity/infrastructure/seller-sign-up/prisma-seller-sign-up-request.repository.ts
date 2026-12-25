import { timingSafeEqual } from 'node:crypto';
import { parseMarketId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import type {
  SellerSignUpHolder,
  SellerSignUpRequestRepository,
} from '../../application/ports/seller-sign-up-request.repository';
import type { SellerSignUpRequest } from '../../domain/seller-sign-up-request';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** `attempts` is a smallint. */
const MAX_STORED_ATTEMPTS = 32767;
const HASH_BYTES = 32;

const SELECTED = {
  id: true,
  marketId: true,
  emailTyped: true,
  emailNormalized: true,
  displayName: true,
  codeHash: true,
  attempts: true,
  expiresAt: true,
  verifiedAt: true,
  completedAt: true,
  createdAt: true,
} as const;

type Row = {
  id: string;
  marketId: string;
  emailTyped: string;
  emailNormalized: string;
  displayName: string;
  codeHash: Uint8Array | null;
  attempts: number;
  expiresAt: Date;
  verifiedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
};

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && timingSafeEqual(a, b);

/** A hash as its column takes it; every stored hash is 32 bytes. */
function hashBytes(hash: Uint8Array): Uint8Array<ArrayBuffer> {
  if (hash.length !== HASH_BYTES) throw new RangeError('seller sign-up: a 32-byte hash');
  return Uint8Array.from(hash);
}

function toRequest(row: Row): SellerSignUpRequest {
  const marketId = parseMarketId(row.marketId);
  if (!marketId.ok) {
    throw new Error('identity.seller_sign_up_requests: a stored request is malformed');
  }
  return Object.freeze({
    id: row.id as Id<'SellerSignUpRequest'>,
    marketId: marketId.value,
    emailTyped: row.emailTyped,
    emailNormalized: row.emailNormalized,
    displayName: row.displayName,
    attempts: row.attempts,
    mailed: row.codeHash !== null,
    expiresAt: toInstant(row.expiresAt),
    verifiedAt: row.verifiedAt === null ? null : toInstant(row.verifiedAt),
    completedAt: row.completedAt === null ? null : toInstant(row.completedAt),
    createdAt: toInstant(row.createdAt),
  });
}

/**
 * {@link SellerSignUpRequestRepository} on `identity.seller_sign_up_requests` (ADR-0071 decision 6).
 * Every statement goes through `PrismaService.tx(market)` with `marketId` at the top level of
 * `where` (P 4). The hashes are the only secrets here; they are never logged.
 */
export class PrismaSellerSignUpRequestRepository implements SellerSignUpRequestRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByEmail(
    market: MarketContext,
    emailNormalized: string,
  ): Promise<SellerSignUpRequest | null> {
    const row = await this.table(market).findFirst({
      where: { marketId: market.marketId, emailNormalized },
      select: SELECTED,
    });
    return row === null ? null : toRequest(row);
  }

  async findByBrowserTokenHash(
    market: MarketContext,
    browserTokenHash: Uint8Array,
  ): Promise<SellerSignUpRequest | null> {
    const presented = hashBytes(browserTokenHash);
    const row = await this.table(market).findFirst({
      where: { marketId: market.marketId, browserTokenHash: presented },
      select: { ...SELECTED, browserTokenHash: true },
    });
    // Found by equality on the unique index; the constant-time comparison is defence in depth.
    if (row === null || row.browserTokenHash === null) return null;
    return sameBytes(row.browserTokenHash, presented) ? toRequest(row) : null;
  }

  async findById(
    market: MarketContext,
    id: Id<'SellerSignUpRequest'>,
  ): Promise<SellerSignUpRequest | null> {
    const row = await this.table(market).findFirst({
      where: { marketId: market.marketId, id },
      select: SELECTED,
    });
    return row === null ? null : toRequest(row);
  }

  async replace(
    market: MarketContext,
    request: SellerSignUpRequest,
    holder: SellerSignUpHolder,
    latest: SellerSignUpRequest | null,
  ): Promise<boolean> {
    const hash = hashBytes(holder.hash);
    const values = {
      id: request.id,
      emailTyped: request.emailTyped,
      displayName: request.displayName,
      referenceHash: holder.kind === 'reference' ? hash : null,
      browserTokenHash: holder.kind === 'browser' ? hash : null,
      codeHash: null,
      attempts: request.attempts,
      expiresAt: toDate(request.expiresAt),
      verifiedAt: null,
      completedAt: null,
      createdAt: toDate(request.createdAt),
    };
    if (latest !== null) {
      // Only the row the caller read, unverified as it was: a code that was entered meanwhile or a
      // newer request is not lost (Mojtaba M1).
      const { count } = await this.table(market).updateMany({
        where: {
          marketId: market.marketId,
          id: latest.id,
          verifiedAt: latest.verifiedAt === null ? null : toDate(latest.verifiedAt),
        },
        data: values,
      });
      return count === 1;
    }
    // One INSERT ... ON CONFLICT DO UPDATE on the address key: two racing first requests for one
    // address leave exactly one row, the later one's.
    await this.table(market).upsert({
      where: {
        marketId: market.marketId,
        marketId_emailNormalized: {
          marketId: market.marketId,
          emailNormalized: request.emailNormalized,
        },
      },
      create: {
        ...values,
        marketId: market.marketId,
        tenantId: market.tenantId,
        emailNormalized: request.emailNormalized,
      },
      // The guard refuses Market and tenant in an update's data (P 4.1 row 7).
      update: values,
      select: { id: true },
    });
    return true;
  }

  async open(
    market: MarketContext,
    referenceHash: Uint8Array,
    browserTokenHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.table(market).updateMany({
      where: {
        marketId: market.marketId,
        referenceHash: hashBytes(referenceHash),
        expiresAt: { gt: toDate(now) },
      },
      data: { referenceHash: null, browserTokenHash: hashBytes(browserTokenHash) },
    });
    return count === 1;
  }

  async storeCode(
    market: MarketContext,
    id: Id<'SellerSignUpRequest'>,
    codeHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.table(market).updateMany({
      where: {
        marketId: market.marketId,
        id,
        codeHash: null,
        verifiedAt: null,
        expiresAt: { gt: toDate(now) },
      },
      data: { codeHash: hashBytes(codeHash) },
    });
    return count === 1;
  }

  async reserveAttempt(
    market: MarketContext,
    id: Id<'SellerSignUpRequest'>,
    maxAttempts: number,
    now: Temporal.Instant,
  ): Promise<boolean> {
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > MAX_STORED_ATTEMPTS) {
      throw new RangeError('reserveAttempt: a positive whole limit within a smallint');
    }
    const { count } = await this.table(market).updateMany({
      where: {
        marketId: market.marketId,
        id,
        codeHash: { not: null },
        attempts: { lt: maxAttempts },
        verifiedAt: null,
        expiresAt: { gt: toDate(now) },
      },
      data: { attempts: { increment: 1 } },
    });
    return count === 1;
  }

  async codeMatches(
    market: MarketContext,
    id: Id<'SellerSignUpRequest'>,
    codeHash: Uint8Array,
  ): Promise<boolean> {
    const row = await this.table(market).findFirst({
      where: { marketId: market.marketId, id },
      select: { codeHash: true },
    });
    if (row === null || row.codeHash === null) return false;
    return sameBytes(row.codeHash, hashBytes(codeHash));
  }

  async markVerified(
    market: MarketContext,
    id: Id<'SellerSignUpRequest'>,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const at = toDate(now);
    const { count } = await this.table(market).updateMany({
      where: {
        marketId: market.marketId,
        id,
        codeHash: { not: null },
        verifiedAt: null,
        expiresAt: { gt: at },
      },
      data: { verifiedAt: at },
    });
    return count === 1;
  }

  async markCompleted(
    market: MarketContext,
    id: Id<'SellerSignUpRequest'>,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.table(market).updateMany({
      where: { marketId: market.marketId, id, verifiedAt: { not: null }, completedAt: null },
      data: { completedAt: toDate(now) },
    });
    return count === 1;
  }

  async purgeExpired(
    market: MarketContext,
    windowStartedBefore: Temporal.Instant,
  ): Promise<number> {
    const before = toDate(windowStartedBefore);
    // Rows live about an hour, so the table stays small and needs no index of its own.
    const { count } = await this.table(market).deleteMany({
      where: {
        marketId: market.marketId,
        OR: [
          { verifiedAt: null, expiresAt: { lt: before } },
          { verifiedAt: { lt: before } },
          { completedAt: { not: null } },
        ],
      },
    });
    return count;
  }

  private table(market: MarketContext) {
    return this.prisma.tx(market).identitySellerSignUpRequest;
  }
}
