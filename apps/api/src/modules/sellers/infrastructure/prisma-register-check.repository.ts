import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  RegisterCheckLogEntry,
  RegisterCheckRepository,
  RegisterCheckWrite,
} from '../application/ports/register-check.repository';
import { fromLocalDate, toLocalDate } from './local-date';
import { identifierIndexKeyOf, type IdentifierIndexKey } from '../domain/business-identifier';
import {
  NO_REGISTER_TAX_ANSWER,
  REGISTER_CHECKERS,
  REGISTER_MISMATCHES,
  REGISTER_OUTCOMES,
  type RegisterCheck,
  type RegisterCheckerKind,
  type RegisterMismatch,
  type RegisterOutcome,
  type RegisterTaxAnswer,
} from '../domain/register-check';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** A stored row that breaks the domain's rules: a fault of the data, never a value to use. */
export class StoredRegisterCheckError extends Error {
  override readonly name = 'StoredRegisterCheckError';
  constructor(column: string) {
    super(`sellers.register_checks holds an invalid ${column}`);
  }
}

interface Row {
  readonly outcome: string;
  readonly mismatches: string[];
  readonly definiteNegativeAt: Date | null;
  readonly checkedAt: Date;
  readonly checkedByKind: string;
  readonly checkedByAccountId: string | null;
  readonly comparedFileVersion: number;
  readonly registerRegistered: boolean | null;
  readonly registerRegisteredFrom: Date | null;
  readonly registerAnswerAt: Date | null;
  readonly shownNameHash: Uint8Array | null;
}

const taxOf = (
  row: Pick<Row, 'registerRegistered' | 'registerRegisteredFrom'>,
): RegisterTaxAnswer => ({
  registered: row.registerRegistered,
  registeredFrom:
    row.registerRegisteredFrom === null ? null : toLocalDate(row.registerRegisteredFrom),
});

const taxColumns = ({ registered, registeredFrom }: RegisterTaxAnswer) => ({
  registerRegistered: registered,
  registerRegisteredFrom: registeredFrom === null ? null : fromLocalDate(registeredFrom),
});

/** The stored row as the domain knows it; a row that breaks the rules throws. */
export function registerCheckOf(row: Row): RegisterCheck {
  // The CHECK keeps it >= 1; a value outside it is a fault of the data, never a version to trust.
  if (!Number.isSafeInteger(row.comparedFileVersion) || row.comparedFileVersion < 1) {
    throw new StoredRegisterCheckError('compared_file_version');
  }
  if (!(REGISTER_OUTCOMES as readonly string[]).includes(row.outcome)) {
    throw new StoredRegisterCheckError('outcome');
  }
  if (!(REGISTER_CHECKERS as readonly string[]).includes(row.checkedByKind)) {
    throw new StoredRegisterCheckError('checked_by_kind');
  }
  if (row.mismatches.some((flag) => !(REGISTER_MISMATCHES as readonly string[]).includes(flag))) {
    throw new StoredRegisterCheckError('mismatches');
  }
  return {
    outcome: row.outcome as RegisterOutcome,
    mismatches: row.mismatches as RegisterMismatch[],
    definiteNegativeAt: row.definiteNegativeAt === null ? null : toInstant(row.definiteNegativeAt),
    checkedAt: toInstant(row.checkedAt),
    checkedBy: {
      kind: row.checkedByKind as RegisterCheckerKind,
      accountId: row.checkedByAccountId as Id<'Account'> | null,
    },
    comparedFileVersion: row.comparedFileVersion,
    // A node older than these columns replaces the answer of a check and leaves them as they were.
    tax:
      row.registerAnswerAt?.getTime() === row.checkedAt.getTime()
        ? taxOf(row)
        : NO_REGISTER_TAX_ANSWER,
    // Used only for the file version of this answer, so what an older node left behind does no harm.
    shownNameHash: row.shownNameHash === null ? null : new Uint8Array(row.shownNameHash),
  };
}

export const REGISTER_CHECK_COLUMNS = {
  outcome: true,
  mismatches: true,
  definiteNegativeAt: true,
  checkedAt: true,
  checkedByKind: true,
  checkedByAccountId: true,
  comparedFileVersion: true,
  registerRegistered: true,
  registerRegisteredFrom: true,
  registerAnswerAt: true,
  shownNameHash: true,
} as const;

/**
 * {@link RegisterCheckRepository} on `sellers.register_checks` (data design 3.4). Every statement
 * names the primary key `(market_id, seller_id, identifier_index)`, so it is a primary key probe
 * and never reaches another Market's or another seller's row.
 *
 * `record` keeps the sticky negative of `registerCheckAfter` under concurrent writers without a
 * read-modify-write, and makes the row **version-monotonic** (slice 5b; Hassan L1): the row is
 * inserted if absent (`ON CONFLICT DO NOTHING`), and every later write is one `UPDATE … WHERE
 * compared_file_version <= :new`, so a slower writer that compared an older version of the file
 * changes nothing, and in particular never clears `definite_negative_at` or replaces a newer
 * answer. A negative outcome is written by two statements that partition the row on its mark
 * (the first sets the mark with the outcome, the second leaves the mark alone), so the table's
 * CHECKs hold after each statement, also when the row was `active` before. Each statement is
 * atomic; a statement that matches no row writes nothing. The answer is the row as stored, which
 * is not the write when a newer version already holds the row.
 */
export class PrismaRegisterCheckRepository implements RegisterCheckRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    index: IdentifierIndexKey,
  ): Promise<RegisterCheck | null> {
    const row = await this.prisma.tx(market).sellersRegisterCheck.findUnique({
      where: {
        marketId: market.marketId,
        marketId_sellerId_identifierIndex: {
          marketId: market.marketId,
          sellerId,
          identifierIndex: Uint8Array.from(index),
        },
      },
      select: REGISTER_CHECK_COLUMNS,
    });
    return row === null ? null : registerCheckOf(row);
  }

  async record(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    index: IdentifierIndexKey,
    write: RegisterCheckWrite,
  ): Promise<RegisterCheck> {
    const transaction = this.prisma.tx(market);
    const identifierIndex = Uint8Array.from(index);
    const key = { marketId: market.marketId, sellerId, identifierIndex };
    const negative = write.outcome === 'not-found' || write.outcome === 'cancelled';
    const at = toDate(write.checkedAt);
    if (!Number.isSafeInteger(write.comparedFileVersion) || write.comparedFileVersion < 1) {
      throw new RangeError('record: the compared file version is a positive integer');
    }
    const answer = {
      outcome: write.outcome,
      mismatches: [...write.mismatches],
      checkedAt: at,
      checkedByKind: write.checkedBy.kind,
      checkedByAccountId: write.checkedBy.accountId,
      comparedFileVersion: write.comparedFileVersion,
      ...taxColumns(write.tax ?? NO_REGISTER_TAX_ANSWER),
      registerAnswerAt: at,
      shownNameHash: write.shownNameHash == null ? null : Uint8Array.from(write.shownNameHash),
    };
    // Only a row at this version or an older one is replaced (L1): the latest answer of the
    // newest version wins, whatever the order in which the writers commit.
    const notNewer = { ...key, comparedFileVersion: { lte: write.comparedFileVersion } };

    const { count: inserted } = await transaction.sellersRegisterCheck.createMany({
      data: [
        {
          ...key,
          tenantId: market.tenantId,
          ...answer,
          definiteNegativeAt: negative ? at : null,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted === 0) {
      if (negative) {
        // The first negative keeps its mark: a row without one gets this answer's instant ...
        await transaction.sellersRegisterCheck.updateMany({
          where: { ...notNewer, definiteNegativeAt: null },
          data: { ...answer, definiteNegativeAt: at },
        });
        // ... and a row that has one keeps it (a later negative only replaces the answer).
        await transaction.sellersRegisterCheck.updateMany({
          where: { ...notNewer, definiteNegativeAt: { not: null } },
          data: answer,
        });
      } else {
        await transaction.sellersRegisterCheck.updateMany({
          where: notNewer,
          data: {
            ...answer,
            // An active answer replaces a negative; an unavailable one leaves the mark alone.
            ...(write.outcome === 'active' ? { definiteNegativeAt: null } : {}),
          },
        });
      }
    }
    const stored = await transaction.sellersRegisterCheck.findUniqueOrThrow({
      where: { marketId: market.marketId, marketId_sellerId_identifierIndex: key },
      select: REGISTER_CHECK_COLUMNS,
    });
    return registerCheckOf(stored);
  }

  async forgetShownNames(market: MarketContext, sellerId: Id<'Seller'>): Promise<void> {
    await this.prisma.tx(market).sellersRegisterCheck.updateMany({
      where: { marketId: market.marketId, sellerId, shownNameHash: { not: null } },
      data: { shownNameHash: null },
    });
  }

  async log(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    entry: RegisterCheckLogEntry,
  ): Promise<void> {
    await this.prisma.tx(market).sellersRegisterCheckLog.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId,
        identifierIndex: Uint8Array.from(entry.index),
        outcome: entry.outcome,
        ...taxColumns(entry.tax),
        checkedAt: toDate(entry.checkedAt),
        checkedByKind: entry.checkedBy.kind,
        checkedByAccountId: entry.checkedBy.accountId,
      },
      select: { id: true },
    });
  }

  async latestLog(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    index: IdentifierIndexKey,
    limit: number,
  ): Promise<readonly RegisterCheckLogEntry[]> {
    const rows = await this.prisma.tx(market).sellersRegisterCheckLog.findMany({
      where: { marketId: market.marketId, sellerId, identifierIndex: Uint8Array.from(index) },
      orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => {
      const { outcome, checkedBy } = registerCheckOf({
        ...row,
        mismatches: [],
        definiteNegativeAt: null,
        comparedFileVersion: 1,
        registerAnswerAt: null,
        shownNameHash: null,
      });
      return {
        index: identifierIndexKeyOf(row.identifierIndex),
        outcome,
        tax: taxOf(row),
        checkedAt: toInstant(row.checkedAt),
        checkedBy,
      };
    });
  }
}
