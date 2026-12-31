import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { AuditActionCatalogue } from '../../audit/audit-action-catalogue';
import { AUDIT_TIME_RANGE } from '../../audit/audit-chain-policy';
import {
  ACTION_TEXT,
  changedFieldNames,
  MAX_SUBJECT_ACTIVITY_PAGE,
  MAX_SUBJECT_SIDE_TYPES,
  MAX_SUBJECT_TARGET_TYPES,
  SUBJECT_ACTIVITY_ACTOR_TYPES,
  SubjectActivityRefusedError,
  type SubjectActivityActorType,
  type SubjectActivityFilter,
  type SubjectActivityReader,
  type SubjectActivityRow,
  type SubjectActivityScope,
  type SubjectActivitySort,
} from '../../audit/subject-activity-reader';
import { RARE_SELLER_FIELDS } from '../../audit/audit-log-reader';
import type { RawReadPort } from '../raw-reads/raw-read-port';
import { auditTx } from './audit-transaction';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SELLER_FIELDS = ['sellerId', ...RARE_SELLER_FIELDS] as const;
/** The last instant whose ISO text PostgreSQL reads with four digits of the year. */
const LATEST = Temporal.Instant.from('9999-12-31T00:00:00Z');
const dateOf = (instant: Temporal.Instant): string =>
  new Date(instant.epochMilliseconds).toISOString();

const COLUMNS = {
  id: true,
  occurredAt: true,
  actorType: true,
  actorId: true,
  actingAsId: true,
  action: true,
  targetType: true,
  targetId: true,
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
  readonly before: unknown;
  readonly after: unknown;
}

const bounded = (value: number, min: number, max: number): boolean =>
  Number.isSafeInteger(value) && value >= min && value <= max;

/** The two lists of target types a read uses. */
interface Types {
  readonly own: readonly string[];
  readonly side: readonly string[];
}

/**
 * The {@link SubjectActivityReader} over `platform.audit_log` in the open read-only unit. The ids of
 * a page and the count come from the raw statements `audit-subject-*` (DP 11.7): one index range for
 * the rows whose target is the subject and one for each side that can name it, so a seller's activity
 * is a few range scans whatever the size of the log. The rows of those ids are read by primary key;
 * their sides only name the changed fields, and the values are dropped before return.
 */
class PrismaSubjectActivityReader implements SubjectActivityReader {
  constructor(
    private readonly catalogue: AuditActionCatalogue,
    private readonly raw: RawReadPort,
  ) {}

  async page(
    market: MarketContext,
    filter: SubjectActivityFilter,
    sort: SubjectActivitySort,
    offset: number,
    limit: number,
  ): Promise<readonly SubjectActivityRow[]> {
    if (!bounded(limit, 1, MAX_SUBJECT_ACTIVITY_PAGE)) {
      throw new SubjectActivityRefusedError('window-invalid');
    }
    const ids = await this.#find(market, filter, sort, offset, limit);
    if (ids.length === 0) return [];
    const found = new Map((await this.byIds(market, filter, ids)).map((row) => [row.id, row]));
    return ids.flatMap((id) => found.get(id) ?? []);
  }

  async count(market: MarketContext, filter: SubjectActivityFilter): Promise<number> {
    const params = this.#params(filter);
    const rows = await this.raw.rawRead(market, 'platform.audit-subject-count', params);
    return rows[0]?.count ?? 0;
  }

  async ids(
    market: MarketContext,
    filter: SubjectActivityFilter,
    sort: SubjectActivitySort,
    max: number,
  ): Promise<readonly string[]> {
    return this.#find(market, filter, sort, 0, max);
  }

  async byIds(
    market: MarketContext,
    scope: SubjectActivityScope,
    ids: readonly string[],
  ): Promise<readonly SubjectActivityRow[]> {
    const { own, side } = this.#types(scope);
    if (!bounded(ids.length, 0, MAX_SUBJECT_ACTIVITY_PAGE))
      throw new SubjectActivityRefusedError('window-invalid');
    if (ids.length === 0) return [];
    const rows: Row[] = await auditTx(market).auditLog.findMany({
      where: {
        marketId: market.marketId,
        id: { in: [...ids] },
        OR: [
          { targetType: { in: [...own] }, targetId: scope.targetId },
          { targetType: { in: [...side] } },
        ],
      },
      select: COLUMNS,
    });
    const ignore = new Set(scope.ignoreKeys);
    return rows
      .filter(
        (row) =>
          own.includes(row.targetType) ||
          names(row.before, scope.targetId) ||
          names(row.after, scope.targetId),
      )
      .map((row) => rowOf(row, ignore));
  }

  async #find(
    market: MarketContext,
    filter: SubjectActivityFilter,
    sort: SubjectActivitySort,
    offset: number,
    limit: number,
  ): Promise<readonly string[]> {
    if (!bounded(offset, 0, 2_000_000_000) || !bounded(limit, 1, 100_000)) {
      throw new SubjectActivityRefusedError('window-invalid');
    }
    const rows = await this.raw.rawRead(market, 'platform.audit-subject-page', {
      ...this.#params(filter),
      order: `${sort.key}-${sort.direction}`,
      limit: String(limit),
      offset: String(offset),
    });
    return rows.map((row) => row.id);
  }

  #types(scope: SubjectActivityScope): Types {
    if (!this.catalogue.sealed) throw new SubjectActivityRefusedError('catalogue-not-sealed');
    const own = [...new Set(scope.targetTypes)];
    const side = [...new Set(scope.sideTargetTypes)];
    if (
      !bounded(own.length, 1, MAX_SUBJECT_TARGET_TYPES) ||
      side.length > MAX_SUBJECT_SIDE_TYPES ||
      side.some((type) => own.includes(type))
    ) {
      throw new SubjectActivityRefusedError('target-types-invalid');
    }
    if ([...own, ...side].some((type) => !this.catalogue.declaresTargetType(type))) {
      throw new SubjectActivityRefusedError('target-type-not-in-catalogue');
    }
    if (!UUID.test(scope.targetId)) throw new SubjectActivityRefusedError('subject-invalid');
    return { own, side };
  }

  #params(filter: SubjectActivityFilter) {
    const { own, side } = this.#types(filter);
    const only = filter.onlyTargetTypes;
    if (
      only !== null &&
      (only.length < 1 || only.some((type) => !own.includes(type) && !side.includes(type)))
    ) {
      throw new SubjectActivityRefusedError('target-types-invalid');
    }
    const chosen = (types: readonly string[]) =>
      only === null ? types : types.filter((type) => only.includes(type));
    const text = filter.actionText;
    if (text !== null && !ACTION_TEXT.test(text)) {
      throw new SubjectActivityRefusedError('action-text-invalid');
    }
    const { from, to } = filter;
    if (from !== null && to !== null && Temporal.Instant.compare(from, to) >= 0) {
      throw new SubjectActivityRefusedError('window-invalid');
    }
    const sideTargetTypes = chosen(side);
    const definitions = this.catalogue.snapshot();
    return {
      subject: filter.targetId,
      targetTypes: chosen(own),
      sideTargetTypes,
      rareSellerActions: definitions
        .filter(
          ({ targetType, before, after }) =>
            sideTargetTypes.includes(targetType) &&
            RARE_SELLER_FIELDS.some((name) => name in (before ?? {}) || name in (after ?? {})),
        )
        .map(({ action }) => action),
      actionScope: text === null ? 'all' : 'some',
      // Like the target types: a row of an action that is no longer registered is not found by text.
      actions:
        text === null
          ? []
          : definitions.map(({ action }) => action).filter((action) => action.includes(text)),
      actorTypes: [...(filter.actorTypes ?? SUBJECT_ACTIVITY_ACTOR_TYPES)],
      from: dateOf(from ?? AUDIT_TIME_RANGE.from),
      until: dateOf(to ?? LATEST),
    };
  }
}

/** Whether a side names the subject in one of the fields that hold a seller. */
const names = (side: unknown, subject: string): boolean =>
  typeof side === 'object' &&
  side !== null &&
  SELLER_FIELDS.some((field) => (side as Readonly<Record<string, unknown>>)[field] === subject);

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
  raw: RawReadPort,
): SubjectActivityReader {
  return new PrismaSubjectActivityReader(catalogue, raw);
}
