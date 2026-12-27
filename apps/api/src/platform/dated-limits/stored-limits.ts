import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { StaleAggregateError } from '../unit-of-work/errors';
import type { LimitDefinition, LimitVersion } from './limit';
import type { LimitRepository } from './ports';

/** The columns of a module's `limit_versions` table, as its Prisma model names them. */
export interface LimitRow {
  readonly id: string;
  readonly setting: string;
  readonly amount: bigint;
  readonly amountBefore: bigint;
  readonly supersedesId: string | null;
  readonly reason: string;
  readonly requestedAt: Date;
  readonly requestedBy: string;
  readonly needsApproval: boolean;
  readonly approvedAt: Date | null;
  readonly approvedBy: string | null;
  readonly startsAt: Date | null;
  readonly cancelledAt: Date | null;
  readonly cancelledBy: string | null;
  readonly cancelReason: string | null;
}

/** The calls made on the two delegates of a module: `limit_versions` and `limit_locks`. */
export interface LimitTables {
  readonly versions: {
    findMany(args: object): Promise<readonly LimitRow[]>;
    createMany(args: object): Promise<{ readonly count: number }>;
    updateMany(args: object): Promise<{ readonly count: number }>;
  };
  readonly locks: {
    createMany(args: object): Promise<{ readonly count: number }>;
    updateMany(args: object): Promise<{ readonly count: number }>;
  };
}

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const maybeDate = (instant: Temporal.Instant | null) => (instant === null ? null : toDate(instant));
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeInstant = (date: Date | null) => (date === null ? null : toInstant(date));

/**
 * {@link LimitRepository} on a module's own two tables, scoped by `marketId` in every `where`. The
 * module's infrastructure passes its delegates, asked for on every call:
 * `(market) => ({ versions: prisma.tx(market).walletLimitVersion, … })`.
 */
export class StoredLimits<S extends string> implements LimitRepository<S> {
  readonly #settings: readonly string[];

  constructor(
    private readonly tables: (market: MarketContext) => LimitTables,
    definitions: readonly LimitDefinition<S>[],
  ) {
    this.#settings = definitions.map(({ setting }) => setting);
  }

  async lock(market: MarketContext, at: Temporal.Instant): Promise<void> {
    // The guarded client sends no raw SQL: the update takes the row lock until the unit ends.
    const { locks } = this.tables(market);
    await locks.createMany({
      data: [{ marketId: market.marketId, tenantId: market.tenantId, touchedAt: toDate(at) }],
      skipDuplicates: true,
    });
    await locks.updateMany({
      where: { marketId: market.marketId },
      data: { touchedAt: toDate(at) },
    });
  }

  /**
   * The rows of the limits this code knows. A row of a limit that a newer release added must not stop
   * an older node, which reads the others for every payment, from reading them.
   */
  protected known(market: MarketContext) {
    return { marketId: market.marketId, setting: { in: [...this.#settings] } };
  }

  async live(market: MarketContext) {
    const rows = await this.tables(market).versions.findMany({
      where: { ...this.known(market), cancelledAt: null },
    });
    return rows.map((row) => this.#versionOf(row));
  }

  async latest(market: MarketContext, limit: number) {
    const rows = await this.tables(market).versions.findMany({
      where: this.known(market),
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map((row) => this.#versionOf(row));
  }

  async find(market: MarketContext, id: Id<'LimitVersion'>) {
    const [row] = await this.tables(market).versions.findMany({
      where: { ...this.known(market), id },
      take: 1,
    });
    return row === undefined ? null : this.#versionOf(row);
  }

  async insert(market: MarketContext, version: LimitVersion<S>): Promise<void> {
    await this.tables(market).versions.createMany({
      data: [
        {
          id: version.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          setting: version.setting,
          amount: version.amount,
          amountBefore: version.amountBefore,
          supersedesId: version.supersedesId,
          reason: version.reason,
          requestedAt: toDate(version.requestedAt),
          requestedBy: version.requestedBy,
          needsApproval: version.needsApproval,
          startsAt: maybeDate(version.startsAt),
        },
      ],
    });
  }

  approve(market: MarketContext, change: Parameters<LimitRepository<S>['approve']>[1]) {
    return this.#write(
      market,
      { id: change.id, needsApproval: true, approvedAt: null, cancelledAt: null },
      {
        approvedAt: toDate(change.approvedAt),
        approvedBy: change.approvedBy,
        startsAt: toDate(change.startsAt),
      },
    );
  }

  cancel(market: MarketContext, change: Parameters<LimitRepository<S>['cancel']>[1]) {
    return this.#write(
      market,
      { id: change.id, cancelledAt: null },
      {
        cancelledAt: toDate(change.cancelledAt),
        cancelledBy: change.cancelledBy,
        cancelReason: change.cancelReason,
      },
    );
  }

  async #write(
    market: MarketContext,
    where: { readonly id: string } & Record<string, unknown>,
    data: object,
  ): Promise<void> {
    const changed = await this.tables(market).versions.updateMany({
      where: { marketId: market.marketId, ...where },
      data,
    });
    if (changed.count !== 1) throw new StaleAggregateError('LimitVersion', where.id);
  }

  #versionOf(row: LimitRow): LimitVersion<S> {
    return {
      id: row.id as Id<'LimitVersion'>,
      setting: row.setting as S,
      amount: row.amount,
      amountBefore: row.amountBefore,
      supersedesId: row.supersedesId as Id<'LimitVersion'> | null,
      reason: row.reason,
      requestedAt: toInstant(row.requestedAt),
      requestedBy: row.requestedBy as Id<'Account'>,
      needsApproval: row.needsApproval,
      approvedAt: maybeInstant(row.approvedAt),
      approvedBy: row.approvedBy as Id<'Account'> | null,
      startsAt: maybeInstant(row.startsAt),
      cancelledAt: maybeInstant(row.cancelledAt),
      cancelledBy: row.cancelledBy as Id<'Account'> | null,
      cancelReason: row.cancelReason,
    };
  }
}
