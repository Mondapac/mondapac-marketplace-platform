import { timingSafeEqual } from 'node:crypto';
import { parseMarketId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import type { EmailSignInCodeRepository } from '../../application/ports/email-sign-in-code.repository';
import type { EmailSignInCode } from '../../domain/email-sign-in-code';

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
  codeHash: Uint8Array | null;
  attempts: number;
  expiresAt: Date;
  verifiedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
};

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && timingSafeEqual(a, b);

function toCode(row: Row): EmailSignInCode {
  const marketId = parseMarketId(row.marketId);
  if (!marketId.ok) throw new Error('identity.email_sign_in_codes: a stored request is malformed');
  return Object.freeze({
    id: row.id as Id<'EmailSignInCode'>,
    marketId: marketId.value,
    emailTyped: row.emailTyped,
    emailNormalized: row.emailNormalized,
    attempts: row.attempts,
    mailed: row.codeHash !== null,
    expiresAt: toInstant(row.expiresAt),
    verifiedAt: row.verifiedAt === null ? null : toInstant(row.verifiedAt),
    completedAt: row.completedAt === null ? null : toInstant(row.completedAt),
    createdAt: toInstant(row.createdAt),
  });
}

/**
 * {@link EmailSignInCodeRepository} on `identity.email_sign_in_codes` (buyer sign-in phase 1).
 * Every statement goes through `PrismaService.tx(market)` with `marketId` at the top level of
 * `where` (P 4). A request changes only by single guarded statements, like the sign-in challenge
 * (M1, HF1). The hashes are the only secrets here; they are never logged.
 */
export class PrismaEmailSignInCodeRepository implements EmailSignInCodeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByEmail(
    market: MarketContext,
    emailNormalized: string,
  ): Promise<EmailSignInCode | null> {
    const row = await this.prisma.tx(market).identityEmailSignInCode.findFirst({
      where: { marketId: market.marketId, emailNormalized },
      select: SELECTED,
    });
    return row === null ? null : toCode(row);
  }

  async findByBrowserTokenHash(
    market: MarketContext,
    browserTokenHash: Uint8Array,
  ): Promise<EmailSignInCode | null> {
    const presented = Uint8Array.from(browserTokenHash);
    const row = await this.prisma.tx(market).identityEmailSignInCode.findFirst({
      where: { marketId: market.marketId, browserTokenHash: presented },
      select: { ...SELECTED, browserTokenHash: true },
    });
    // Found by equality on the unique index; the constant-time comparison is defence in depth.
    if (row === null || !sameBytes(row.browserTokenHash, presented)) return null;
    return toCode(row);
  }

  async findById(
    market: MarketContext,
    id: Id<'EmailSignInCode'>,
  ): Promise<EmailSignInCode | null> {
    const row = await this.prisma.tx(market).identityEmailSignInCode.findFirst({
      where: { marketId: market.marketId, id },
      select: SELECTED,
    });
    return row === null ? null : toCode(row);
  }

  async replace(
    market: MarketContext,
    code: EmailSignInCode,
    browserTokenHash: Uint8Array,
  ): Promise<void> {
    if (browserTokenHash.length !== HASH_BYTES) {
      throw new RangeError('replace: a 32-byte browser-token hash is required');
    }
    const values = {
      id: code.id,
      emailTyped: code.emailTyped,
      browserTokenHash: Uint8Array.from(browserTokenHash),
      codeHash: null,
      attempts: code.attempts,
      expiresAt: toDate(code.expiresAt),
      verifiedAt: null,
      completedAt: null,
      createdAt: toDate(code.createdAt),
    };
    // One INSERT ... ON CONFLICT DO UPDATE on the address key: two racing requests for one
    // address leave exactly one row, the later one's.
    await this.prisma.tx(market).identityEmailSignInCode.upsert({
      where: {
        marketId: market.marketId,
        marketId_emailNormalized: {
          marketId: market.marketId,
          emailNormalized: code.emailNormalized,
        },
      },
      create: {
        ...values,
        marketId: market.marketId,
        tenantId: market.tenantId,
        emailNormalized: code.emailNormalized,
      },
      // The guard refuses Market and tenant in an update's data (P 4.1 row 7).
      update: values,
      select: { id: true },
    });
  }

  async storeCode(
    market: MarketContext,
    id: Id<'EmailSignInCode'>,
    codeHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<boolean> {
    if (codeHash.length !== HASH_BYTES) throw new RangeError('storeCode: a 32-byte hash');
    const { count } = await this.prisma.tx(market).identityEmailSignInCode.updateMany({
      where: {
        marketId: market.marketId,
        id,
        codeHash: null,
        verifiedAt: null,
        expiresAt: { gt: toDate(now) },
      },
      data: { codeHash: Uint8Array.from(codeHash) },
    });
    return count === 1;
  }

  async reserveAttempt(
    market: MarketContext,
    id: Id<'EmailSignInCode'>,
    maxAttempts: number,
    now: Temporal.Instant,
  ): Promise<boolean> {
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > MAX_STORED_ATTEMPTS) {
      throw new RangeError('reserveAttempt: a positive whole limit within a smallint');
    }
    const { count } = await this.prisma.tx(market).identityEmailSignInCode.updateMany({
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
    id: Id<'EmailSignInCode'>,
    codeHash: Uint8Array,
  ): Promise<boolean> {
    const row = await this.prisma.tx(market).identityEmailSignInCode.findFirst({
      where: { marketId: market.marketId, id },
      select: { codeHash: true },
    });
    if (row === null || row.codeHash === null) return false;
    return sameBytes(row.codeHash, Uint8Array.from(codeHash));
  }

  async markVerified(
    market: MarketContext,
    id: Id<'EmailSignInCode'>,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const at = toDate(now);
    const { count } = await this.prisma.tx(market).identityEmailSignInCode.updateMany({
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
    id: Id<'EmailSignInCode'>,
    now: Temporal.Instant,
    notAfter: Temporal.Instant | null,
  ): Promise<boolean> {
    if (notAfter !== null && Temporal.Instant.compare(now, notAfter) > 0) return false;
    const { count } = await this.prisma.tx(market).identityEmailSignInCode.updateMany({
      where: {
        marketId: market.marketId,
        id,
        verifiedAt: { not: null },
        completedAt: null,
      },
      data: { completedAt: toDate(now) },
    });
    return count === 1;
  }

  async purgeExpired(
    market: MarketContext,
    before: Temporal.Instant,
    verifiedBefore: Temporal.Instant,
  ): Promise<number> {
    // Rows live minutes, so the table stays small and needs no index of its own.
    const { count } = await this.prisma.tx(market).identityEmailSignInCode.deleteMany({
      where: {
        marketId: market.marketId,
        OR: [
          { verifiedAt: null, expiresAt: { lt: toDate(before) } },
          { verifiedAt: { lt: toDate(verifiedBefore) } },
          { completedAt: { not: null } },
        ],
      },
    });
    return count;
  }
}
