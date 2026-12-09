import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { AuditActionCatalogue } from '../../audit/audit-action-catalogue';
import { AUDIT_TIME_RANGE } from '../../audit/audit-chain-policy';
import {
  ACTION_TEXT,
  changedFieldNames,
  MAX_SUBJECT_ACTIVITY_PAGE,
  MAX_SUBJECT_TARGET_TYPES,
  SubjectActivityRefusedError,
  type SubjectActivityActorType,
  type SubjectActivityFilter,
  type SubjectActivityReader,
  type SubjectActivityRow,
  type SubjectActivityScope,
  type SubjectActivitySort,
} from '../../audit/subject-activity-reader';
import { auditTx } from './audit-transaction';

const IN_RANGE = {
  gte: new Date(AUDIT_TIME_RANGE.from.epochMilliseconds),
  lt: new Date(AUDIT_TIME_RANGE.until.epochMilliseconds),
};

const COLUMNS = {
  id: true,
  occurredAt: true,
  actorType: true,
  actorId: true,
  actingAsId: true,
  action: true,
  targetType: true,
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
  readonly before: unknown;
  readonly after: unknown;
}

const bounded = (value: number, min: number, max: number): boolean =>
  Number.isSafeInteger(value) && value >= min && value <= max;

/**
 * The {@link SubjectActivityReader} over `platform.audit_log` in the open unit (`auditTx`). The
 * subject's rows lead with Market, target type and target id, the columns of the target index
 * (DP 11.7), so a seller's activity is a few index range scans whatever the size of the log. The
 * sides are read here only to name the changed fields; their values are dropped before return.
 */
class PrismaSubjectActivityReader implements SubjectActivityReader {
  constructor(private readonly catalogue: AuditActionCatalogue) {}

  async page(
    market: MarketContext,
    filter: SubjectActivityFilter,
    sort: SubjectActivitySort,
    offset: number,
    limit: number,
  ): Promise<readonly SubjectActivityRow[]> {
    const where = this.#where(market, filter);
    if (
      !bounded(offset, 0, Number.MAX_SAFE_INTEGER) ||
      !bounded(limit, 1, MAX_SUBJECT_ACTIVITY_PAGE)
    )
      throw new SubjectActivityRefusedError('window-invalid');
    const rows: Row[] = await auditTx(market).auditLog.findMany({
      where,
      orderBy: orderOf(sort),
      skip: offset,
      take: limit,
      select: COLUMNS,
    });
    const ignore = new Set(filter.ignoreKeys);
    return rows.map((row) => rowOf(row, ignore));
  }

  async count(market: MarketContext, filter: SubjectActivityFilter): Promise<number> {
    return auditTx(market).auditLog.count({ where: this.#where(market, filter) });
  }

  async ids(
    market: MarketContext,
    filter: SubjectActivityFilter,
    sort: SubjectActivitySort,
    max: number,
  ): Promise<readonly string[]> {
    const where = this.#where(market, filter);
    if (!bounded(max, 1, 100_000)) throw new SubjectActivityRefusedError('window-invalid');
    const rows: { id: string }[] = await auditTx(market).auditLog.findMany({
      where,
      orderBy: orderOf(sort),
      take: max,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async byIds(
    market: MarketContext,
    scope: SubjectActivityScope,
    ids: readonly string[],
  ): Promise<readonly SubjectActivityRow[]> {
    const where = this.#scope(market, scope, null);
    if (!bounded(ids.length, 0, MAX_SUBJECT_ACTIVITY_PAGE))
      throw new SubjectActivityRefusedError('window-invalid');
    if (ids.length === 0) return [];
    const rows: Row[] = await auditTx(market).auditLog.findMany({
      where: { ...where, id: { in: [...ids] } },
      select: COLUMNS,
    });
    const ignore = new Set(scope.ignoreKeys);
    return rows.map((row) => rowOf(row, ignore));
  }

  #scope(market: MarketContext, scope: SubjectActivityScope, only: readonly string[] | null) {
    if (!this.catalogue.sealed) throw new SubjectActivityRefusedError('catalogue-not-sealed');
    const types = [...new Set(scope.targetTypes)];
    if (types.length < 1 || types.length > MAX_SUBJECT_TARGET_TYPES) {
      throw new SubjectActivityRefusedError('target-types-invalid');
    }
    for (const type of types) {
      if (!this.catalogue.declaresTargetType(type)) {
        throw new SubjectActivityRefusedError('target-type-not-in-catalogue');
      }
    }
    let chosen = types;
    if (only !== null) {
      if (only.length < 1 || only.some((type) => !types.includes(type))) {
        throw new SubjectActivityRefusedError('target-types-invalid');
      }
      chosen = [...new Set(only)];
    }
    if (typeof scope.targetId !== 'string' || scope.targetId === '') {
      throw new SubjectActivityRefusedError('target-types-invalid');
    }
    return {
      marketId: market.marketId,
      targetType: { in: chosen },
      targetId: scope.targetId,
      occurredAt: IN_RANGE,
    };
  }

  #where(market: MarketContext, filter: SubjectActivityFilter) {
    const base = this.#scope(market, filter, filter.onlyTargetTypes);
    if (filter.actionText !== null && !ACTION_TEXT.test(filter.actionText)) {
      throw new SubjectActivityRefusedError('action-text-invalid');
    }
    if (
      filter.from !== null &&
      filter.to !== null &&
      Temporal.Instant.compare(filter.from, filter.to) >= 0
    ) {
      throw new SubjectActivityRefusedError('window-invalid');
    }
    const window: object[] = [];
    if (filter.from !== null) {
      window.push({ occurredAt: { gte: new Date(filter.from.epochMilliseconds) } });
    }
    if (filter.to !== null) {
      window.push({ occurredAt: { lt: new Date(filter.to.epochMilliseconds) } });
    }
    return {
      ...base,
      ...(filter.actorTypes === null ? {} : { actorType: { in: [...filter.actorTypes] } }),
      // The text holds no `%` or `_` (ACTION_TEXT), so it is matched literally.
      ...(filter.actionText === null ? {} : { action: { contains: filter.actionText } }),
      AND: window,
    };
  }
}

function orderOf(sort: SubjectActivitySort) {
  const time = [
    { occurredAt: sort.key === 'occurred' ? sort.direction : ('desc' as const) },
    { id: sort.key === 'occurred' ? sort.direction : ('desc' as const) },
  ];
  return sort.key === 'action' ? [{ action: sort.direction }, ...time] : time;
}

function rowOf(row: Row, ignore: ReadonlySet<string>): SubjectActivityRow {
  return {
    id: row.id,
    occurredAt: Temporal.Instant.fromEpochMilliseconds(row.occurredAt.getTime()),
    actorType: row.actorType as SubjectActivityActorType,
    actorId: row.actorId,
    actingAsId: row.actingAsId,
    action: row.action,
    targetType: row.targetType,
    fields: changedFieldNames(row.before, row.after, ignore),
  };
}

/** The reader of a consumer, for `PersistenceModule.subjectActivityReaderFor`. */
export function createSubjectActivityReader(
  catalogue: AuditActionCatalogue,
): SubjectActivityReader {
  return new PrismaSubjectActivityReader(catalogue);
}
