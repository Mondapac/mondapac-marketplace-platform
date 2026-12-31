import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { AuditActionCatalogue } from '../../audit/audit-action-catalogue';
import { AUDIT_TIME_RANGE } from '../../audit/audit-chain-policy';
import {
  AUDIT_LOG_ACTOR_TYPES,
  AUDIT_LOG_COUNT_CAP,
  AuditLogRefusedError,
  MAX_AUDIT_LOG_ACTIONS,
  MAX_AUDIT_LOG_IDS,
  MAX_AUDIT_LOG_PAGE,
  EMPTY_AUDIT_LOG_FILTER,
  RARE_SELLER_FIELDS,
  type AuditLogActorType,
  type AuditLogEntry,
  type AuditLogFilter,
  type AuditLogOwnAct,
  type AuditLogReader,
  type AuditLogRecord,
  type AuditLogRow,
  type AuditLogWindow,
} from '../../audit/audit-log-reader';
import { changedFieldNames } from '../../audit/subject-activity-reader';
import type { RawReadPort } from '../raw-reads/raw-read-port';
import { auditTx } from './audit-transaction';

const NOTHING_IGNORED: ReadonlySet<string> = new Set();
const COLUMNS = {
  id: true,
  occurredAt: true,
  actorType: true,
  actorId: true,
  actingAsId: true,
  action: true,
  targetType: true,
  targetId: true,
  correlationId: true,
  before: true,
  after: true,
} as const;

interface Row {
  readonly id: string;
  readonly occurredAt: Date;
  readonly actorType: string;
  readonly actorId: string | null;
  readonly actingAsId: string | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly correlationId: string;
  readonly before: unknown;
  readonly after: unknown;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FIRST_ID = '00000000-0000-0000-0000-000000000000';
const LAST_ID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
// The rows hold whole milliseconds, so a bound between two of them moves up to the next.
const dateOf = (instant: Temporal.Instant): Date =>
  new Date(instant.epochMilliseconds + (instant.epochNanoseconds % 1_000_000n === 0n ? 0 : 1));
const bounded = (value: number, min: number, max: number): boolean =>
  Number.isSafeInteger(value) && value >= min && value <= max;
const sideOf = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * The {@link AuditLogReader} over `platform.audit_log`. A page is read in two steps: the ids in
 * order, from an index, then the rows of those ids. Three ways find the ids (platform.md 11.7):
 *
 * - by seller or by a pasted id: the raw statement `audit-log-about-*`, a UNION of one ordered and
 *   limited index range per place that can hold the id;
 * - by a list of actions with no narrower filter, when the ranges it reads are small
 *   ({@link AuditLogRanges}): `audit-log-actions-*`, one ordered and limited index range per
 *   action, so a rare action over all time never walks the whole log;
 * - otherwise Prisma, on the index of the time, the account, the target or the request. Actions
 *   with many rows are found quickly there, because they are everywhere in the log.
 */
class PrismaAuditLogReader implements AuditLogReader {
  constructor(
    private readonly catalogue: AuditActionCatalogue,
    private readonly raw: RawReadPort,
    private readonly ranges: AuditLogRanges,
  ) {}

  async page(
    market: MarketContext,
    filter: AuditLogFilter,
    window: AuditLogWindow,
  ): Promise<readonly AuditLogRow[]> {
    if (!bounded(window.limit, 1, MAX_AUDIT_LOG_PAGE)) {
      throw new AuditLogRefusedError('window-invalid');
    }
    return this.byIds(market, await this.#find(market, filter, window));
  }

  async ids(
    market: MarketContext,
    filter: AuditLogFilter,
    direction: 'asc' | 'desc',
    max: number,
  ): Promise<readonly string[]> {
    return this.#find(market, filter, { direction, after: null, offset: 0, limit: max });
  }

  async count(market: MarketContext, filter: AuditLogFilter): Promise<number> {
    const checked = this.#checked(filter);
    if (checked === 'nothing') return 0;
    const cap = AUDIT_LOG_COUNT_CAP + 1;
    if (filter.sellerId !== null || filter.aboutId !== null) {
      return (
        await this.#about(market, filter, { direction: 'desc', after: null, offset: 0, limit: cap })
      ).length;
    }
    return auditTx(market).auditLog.count({
      where: this.#whereOf(market, filter, null, 'desc'),
      take: cap,
    });
  }

  async byIds(market: MarketContext, ids: readonly string[]): Promise<readonly AuditLogRow[]> {
    return (await this.#rowsOf(market, ids)).map(rowOf);
  }

  async records(market: MarketContext, ids: readonly string[]): Promise<readonly AuditLogRecord[]> {
    return (await this.#rowsOf(market, ids)).map(recordOf);
  }

  async #rowsOf(market: MarketContext, ids: readonly string[]): Promise<readonly Row[]> {
    if (!bounded(ids.length, 0, MAX_AUDIT_LOG_PAGE)) {
      throw new AuditLogRefusedError('window-invalid');
    }
    if (ids.length === 0) return [];
    const rows: Row[] = await auditTx(market).auditLog.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      select: COLUMNS,
    });
    const found = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => {
      const row = found.get(id);
      return row === undefined ? [] : [row];
    });
  }

  async entry(market: MarketContext, id: string): Promise<AuditLogEntry | null> {
    if (!UUID.test(id)) throw new AuditLogRefusedError('filter-invalid');
    const row = await auditTx(market).auditLog.findFirst({
      where: { marketId: market.marketId, id },
      select: COLUMNS,
    });
    if (row === null) return null;
    const seal = await auditTx(market).auditLogSeal.findFirst({
      where: { marketId: market.marketId, auditOccurredAt: row.occurredAt, auditLogId: id },
      orderBy: { epoch: 'desc' },
      select: { epoch: true, chainSeq: true, sealedAt: true },
    });
    return {
      ...recordOf(row),
      seal:
        seal === null
          ? null
          : {
              epoch: seal.epoch,
              chainSeq: Number(seal.chainSeq),
              sealedAt: Temporal.Instant.fromEpochMilliseconds(seal.sealedAt.getTime()),
            },
    };
  }

  async hasOwnAct(market: MarketContext, act: AuditLogOwnAct): Promise<boolean> {
    const row = await auditTx(market).auditLog.findFirst({
      where: {
        marketId: market.marketId,
        actorId: act.actorId,
        occurredAt: { gte: dateOf(act.since) },
        action: act.action,
        targetId: act.targetId,
      },
      select: { id: true },
    });
    return row !== null;
  }

  async #find(
    market: MarketContext,
    filter: AuditLogFilter,
    window: AuditLogWindow,
  ): Promise<readonly string[]> {
    if (
      !bounded(window.offset, 0, 1_000_000) ||
      !bounded(window.limit, 1, MAX_AUDIT_LOG_IDS) ||
      (window.after !== null && !UUID.test(window.after.id))
    ) {
      throw new AuditLogRefusedError('window-invalid');
    }
    if (this.#checked(filter) === 'nothing') return [];
    if (filter.sellerId !== null || filter.aboutId !== null) {
      return this.#about(market, filter, window);
    }
    if (
      filter.actions !== null &&
      filter.actorId === null &&
      filter.targetId === null &&
      filter.correlationId === null &&
      (await this.#rangesAreSmall(market, filter, filter.actions.length, window))
    ) {
      const params = {
        actions: [...filter.actions],
        actorTypes: [...(filter.actorTypes ?? AUDIT_LOG_ACTOR_TYPES)],
        targetType: filter.targetType ?? '',
        ...boundsOf(filter, window),
      };
      const rows =
        window.direction === 'desc'
          ? await this.raw.rawRead(market, 'platform.audit-log-actions-newest', params)
          : await this.raw.rawRead(market, 'platform.audit-log-actions-oldest', params);
      return rows.map((row) => row.id);
    }
    const rows: { id: string }[] = await auditTx(market).auditLog.findMany({
      where: this.#whereOf(market, filter, window.after, window.direction),
      orderBy: [{ occurredAt: window.direction }, { id: window.direction }],
      skip: window.offset,
      take: window.limit,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  /**
   * Whether one range per action reads little: few rows by the size of the page, when nothing but
   * the action decides, or few rows of these actions at all.
   */
  async #rangesAreSmall(
    market: MarketContext,
    filter: AuditLogFilter,
    actions: number,
    window: AuditLogWindow,
  ): Promise<boolean> {
    const { reached, existing } = this.ranges;
    if (
      filter.actorTypes === null &&
      filter.targetType === null &&
      actions * (window.offset + window.limit) <= reached
    ) {
      return true;
    }
    const rows = await auditTx(market).auditLog.count({
      where: this.#whereOf(
        market,
        { ...EMPTY_AUDIT_LOG_FILTER, from: filter.from, to: filter.to, actions: filter.actions },
        null,
        'desc',
      ),
      take: existing + 1,
    });
    return rows <= existing;
  }

  /** Every target type of the catalogue: the index of the target begins with the type. */
  #targetTypes(): readonly string[] {
    return [...new Set(this.catalogue.snapshot().map((definition) => definition.targetType))];
  }

  /** The rows about one id. With a seller chip and a pasted id, the pasted id leads. */
  async #about(
    market: MarketContext,
    filter: AuditLogFilter,
    window: AuditLogWindow,
  ): Promise<readonly string[]> {
    const both = filter.sellerId !== null && filter.aboutId !== null;
    const definitions = this.catalogue.snapshot();
    const params = {
      subject: (filter.aboutId ?? filter.sellerId)!,
      reach: filter.aboutId === null ? 'seller' : 'any',
      targetTypes: this.#targetTypes(),
      rareSellerActions: definitions
        .filter(({ before, after }) =>
          RARE_SELLER_FIELDS.some((name) => name in (before ?? {}) || name in (after ?? {})),
        )
        .map((definition) => definition.action),
      actionScope: filter.actions === null ? 'all' : 'some',
      actions: [...(filter.actions ?? [])],
      actorTypes: [...(filter.actorTypes ?? AUDIT_LOG_ACTOR_TYPES)],
      actorId: filter.actorId ?? '',
      targetType: filter.targetType ?? '',
      targetId: filter.targetId ?? '',
      correlationId: filter.correlationId ?? '',
      alsoSeller: both ? filter.sellerId : '',
      ...boundsOf(filter, window),
    };
    const rows =
      window.direction === 'desc'
        ? await this.raw.rawRead(market, 'platform.audit-log-about-newest', params)
        : await this.raw.rawRead(market, 'platform.audit-log-about-oldest', params);
    return rows.map((row) => row.id);
  }

  #whereOf(
    market: MarketContext,
    filter: AuditLogFilter,
    after: AuditLogWindow['after'],
    direction: 'asc' | 'desc',
  ) {
    const { from, until } = AUDIT_TIME_RANGE;
    const cursor = after === null ? null : new Date(after.occurredAt.epochMilliseconds);
    return {
      marketId: market.marketId,
      occurredAt: { gte: dateOf(filter.from ?? from), lt: dateOf(filter.to ?? until) },
      ...(filter.actorTypes === null ? {} : { actorType: { in: [...filter.actorTypes] } }),
      ...(filter.actorId === null ? {} : { actorId: filter.actorId }),
      ...(filter.actions === null ? {} : { action: { in: [...filter.actions] } }),
      ...(filter.targetType !== null
        ? { targetType: filter.targetType }
        : filter.targetId !== null
          ? { targetType: { in: [...this.#targetTypes()] } }
          : {}),
      ...(filter.targetId === null ? {} : { targetId: filter.targetId }),
      ...(filter.correlationId === null ? {} : { correlationId: filter.correlationId }),
      ...(cursor === null || after === null
        ? {}
        : direction === 'desc'
          ? {
              // The first term bounds the index range; the second drops the ties already shown.
              AND: [
                { occurredAt: { lte: cursor } },
                { OR: [{ occurredAt: { lt: cursor } }, { id: { lt: after.id } }] },
              ],
            }
          : {
              AND: [
                { occurredAt: { gte: cursor } },
                { OR: [{ occurredAt: { gt: cursor } }, { id: { gt: after.id } }] },
              ],
            }),
    };
  }

  #checked(filter: AuditLogFilter): 'nothing' | 'something' {
    if (!this.catalogue.sealed) throw new AuditLogRefusedError('catalogue-not-sealed');
    for (const id of [filter.actorId, filter.sellerId, filter.aboutId]) {
      if (id !== null && !UUID.test(id)) throw new AuditLogRefusedError('filter-invalid');
    }
    if ((filter.actions?.length ?? 0) > MAX_AUDIT_LOG_ACTIONS) {
      throw new AuditLogRefusedError('filter-invalid');
    }
    return filter.actions?.length === 0 || filter.actorTypes?.length === 0
      ? 'nothing'
      : 'something';
  }
}

/** The time range, the cursor and the page as the raw statements take them. */
function boundsOf(filter: AuditLogFilter, window: AuditLogWindow) {
  const newest = window.direction === 'desc';
  const { after } = window;
  return {
    from: dateOf(filter.from ?? AUDIT_TIME_RANGE.from).toISOString(),
    until: dateOf(filter.to ?? LATEST).toISOString(),
    cursorAt: (after === null
      ? new Date((newest ? LATEST : AUDIT_TIME_RANGE.from).epochMilliseconds)
      : new Date(after.occurredAt.epochMilliseconds)
    ).toISOString(),
    cursorId: after?.id ?? (newest ? LAST_ID : FIRST_ID),
    // An arm must hold every row the page may need, the pages before it included.
    reachRows: String(window.offset + window.limit),
    limit: String(window.limit),
    offset: String(window.offset),
  };
}
/** The last instant whose ISO text PostgreSQL reads with four digits of the year. */
const LATEST = Temporal.Instant.from('9999-12-31T00:00:00Z');

function rowOf(row: Row): AuditLogRow {
  return {
    id: row.id,
    occurredAt: Temporal.Instant.fromEpochMilliseconds(row.occurredAt.getTime()),
    actorType: row.actorType as AuditLogActorType,
    actorId: row.actorId,
    actingAsId: row.actingAsId,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    correlationId: row.correlationId,
    fields: changedFieldNames(row.before, row.after, NOTHING_IGNORED),
  };
}

const recordOf = (row: Row): AuditLogRecord => ({
  ...rowOf(row),
  before: sideOf(row.before),
  after: sideOf(row.after),
});

/** When one index range per action is read rather than the log by time. */
export interface AuditLogRanges {
  /** Rows the ranges may reach together: the actions times the rows of the page and before it. */
  readonly reached: number;
  /** Rows the actions may have at all in the time asked for. */
  readonly existing: number;
}
/** Measured on 1,000,000 rows (platform.md 11.7). */
const RANGES: AuditLogRanges = { reached: 20_000, existing: 10_000 };

/** The reader of the consumer, for `PersistenceModule.auditLogReaderFor`. */
export function createAuditLogReader(
  catalogue: AuditActionCatalogue,
  raw: RawReadPort,
  ranges: AuditLogRanges = RANGES,
): AuditLogReader {
  return new PrismaAuditLogReader(catalogue, raw, ranges);
}
