import { timingSafeEqual } from 'node:crypto';
import { parseMarketId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import type {
  CreditConfirmationRepository,
  CustomerSignInState,
} from '../../application/ports/credit-confirmation.repository';
import { CREDIT_SPEND_ACTION, type CreditConfirmationCode } from '../../domain/credit-confirmation';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const HASH_BYTES = 32;
/** `attempts` is a smallint. */
const MAX_STORED_ATTEMPTS = 32767;

const SELECTED = {
  id: true,
  marketId: true,
  accountId: true,
  sessionId: true,
  codeHash: true,
  attempts: true,
  expiresAt: true,
  createdAt: true,
} as const;

function toCode(row: {
  readonly id: string;
  readonly marketId: string;
  readonly accountId: string;
  readonly sessionId: string;
  readonly codeHash: Uint8Array | null;
  readonly attempts: number;
  readonly expiresAt: Date;
  readonly createdAt: Date;
}): CreditConfirmationCode {
  const marketId = parseMarketId(row.marketId);
  if (!marketId.ok)
    throw new Error('identity.credit_confirmation_codes: a stored row is malformed');
  return Object.freeze({
    id: row.id as Id<'CreditConfirmationCode'>,
    marketId: marketId.value,
    accountId: row.accountId as Id<'Account'>,
    sessionId: row.sessionId as Id<'Session'>,
    attempts: row.attempts,
    mailed: row.codeHash !== null,
    expiresAt: toInstant(row.expiresAt),
    createdAt: toInstant(row.createdAt),
  });
}

/**
 * {@link CreditConfirmationRepository} on `identity.credit_confirmation_codes`, the proofs of
 * `identity.step_up_proofs` and `identity.accounts.sign_in_changed_at`. Every statement carries
 * `marketId` at the top level of `where` (P 4). The account column is not part of the `Account`
 * aggregate: it is written here only and moves no version.
 */
export class PrismaCreditConfirmationRepository implements CreditConfirmationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async signInStateOf(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<CustomerSignInState | null> {
    const row = await this.prisma.tx(market).identityAccount.findFirst({
      where: { marketId: market.marketId, id: accountId, population: 'customer' },
      select: { status: true, emailVerifiedAt: true, signInChangedAt: true },
    });
    if (row === null) return null;
    return {
      active: row.status === 'active',
      emailVerified: row.emailVerifiedAt !== null,
      signInChangedAt: row.signInChangedAt === null ? null : toInstant(row.signInChangedAt),
    };
  }

  async recordSignInChange(
    market: MarketContext,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<void> {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const { count } = await tx.identityAccount.updateMany({
      where: { marketId, id: accountId, population: 'customer' },
      data: { signInChangedAt: toDate(now) },
    });
    if (count !== 1) throw new Error('recordSignInChange: not a customer account of this Market');
    await tx.identityStepUpProof.deleteMany({
      where: { marketId, actionKey: CREDIT_SPEND_ACTION, session: { marketId, accountId } },
    });
    await tx.identityCreditConfirmationCode.deleteMany({ where: { marketId, accountId } });
  }

  async findBySession(
    market: MarketContext,
    sessionId: Id<'Session'>,
  ): Promise<CreditConfirmationCode | null> {
    const row = await this.prisma.tx(market).identityCreditConfirmationCode.findFirst({
      where: { marketId: market.marketId, sessionId },
      select: SELECTED,
    });
    return row === null ? null : toCode(row);
  }

  async findById(
    market: MarketContext,
    id: Id<'CreditConfirmationCode'>,
  ): Promise<CreditConfirmationCode | null> {
    const row = await this.prisma.tx(market).identityCreditConfirmationCode.findFirst({
      where: { marketId: market.marketId, id },
      select: SELECTED,
    });
    return row === null ? null : toCode(row);
  }

  async replace(market: MarketContext, code: CreditConfirmationCode): Promise<void> {
    const codes = this.prisma.tx(market).identityCreditConfirmationCode;
    await codes.deleteMany({ where: { marketId: market.marketId, sessionId: code.sessionId } });
    await codes.create({
      data: {
        id: code.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        accountId: code.accountId,
        sessionId: code.sessionId,
        codeHash: null,
        attempts: code.attempts,
        expiresAt: toDate(code.expiresAt),
        createdAt: toDate(code.createdAt),
      },
      select: { id: true },
    });
  }

  async storeCode(
    market: MarketContext,
    id: Id<'CreditConfirmationCode'>,
    codeHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<boolean> {
    if (codeHash.length !== HASH_BYTES) throw new RangeError('storeCode: a 32-byte hash');
    const { count } = await this.prisma.tx(market).identityCreditConfirmationCode.updateMany({
      where: { marketId: market.marketId, id, codeHash: null, expiresAt: { gt: toDate(now) } },
      data: { codeHash: Uint8Array.from(codeHash) },
    });
    return count === 1;
  }

  async reserveAttempt(
    market: MarketContext,
    id: Id<'CreditConfirmationCode'>,
    maxAttempts: number,
    now: Temporal.Instant,
  ): Promise<boolean> {
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > MAX_STORED_ATTEMPTS) {
      throw new RangeError('reserveAttempt: a positive whole limit within a smallint');
    }
    const { count } = await this.prisma.tx(market).identityCreditConfirmationCode.updateMany({
      where: {
        marketId: market.marketId,
        id,
        codeHash: { not: null },
        attempts: { lt: maxAttempts },
        expiresAt: { gt: toDate(now) },
      },
      data: { attempts: { increment: 1 } },
    });
    return count === 1;
  }

  async codeMatches(
    market: MarketContext,
    id: Id<'CreditConfirmationCode'>,
    codeHash: Uint8Array,
  ): Promise<boolean> {
    const row = await this.prisma.tx(market).identityCreditConfirmationCode.findFirst({
      where: { marketId: market.marketId, id },
      select: { codeHash: true },
    });
    if (row === null || row.codeHash === null || row.codeHash.length !== codeHash.length) {
      return false;
    }
    return timingSafeEqual(row.codeHash, Uint8Array.from(codeHash));
  }

  async remove(market: MarketContext, id: Id<'CreditConfirmationCode'>): Promise<boolean> {
    const { count } = await this.prisma.tx(market).identityCreditConfirmationCode.deleteMany({
      where: { marketId: market.marketId, id },
    });
    return count === 1;
  }

  async purgeExpired(market: MarketContext, before: Temporal.Instant): Promise<number> {
    const { count } = await this.prisma.tx(market).identityCreditConfirmationCode.deleteMany({
      where: { marketId: market.marketId, expiresAt: { lt: toDate(before) } },
    });
    return count;
  }
}
