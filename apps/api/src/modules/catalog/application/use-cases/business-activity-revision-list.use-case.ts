import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BUSINESS_ACTIVITY_READ } from '../../contracts/permissions';
import {
  activityChanges,
  type ActivityChange,
  type ActivityRevisionAction,
  type ActivityRevisionRecord,
} from '../../domain/business-activity-revision';
import { activityTreeOf } from '../business-activities/activity-reach';
import {
  activityIdOf,
  adminAccountOf,
  closedInput,
  invalid,
  type ValidationFailure,
} from '../business-activities/business-activity-views';
import type { BusinessActivityReader } from '../ports/business-activity.reader';
import type { BusinessActivityRepository } from '../ports/business-activity.repository';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';

export const ACTIVITY_REVISION_PAGE_DEFAULT = 20;
export const ACTIVITY_REVISION_PAGE_MAX = 50;
/** Identity names at most this many accounts a call. */
const ACTOR_BATCH = 100;

/** A change as the page shows it: a category change carries the category's current name. */
export type ActivityChangeView =
  | Exclude<ActivityChange, { readonly field: 'category' }>
  | {
      readonly group: 'added' | 'removed';
      readonly field: 'category';
      readonly categoryId: string;
      /** Null when the category is no longer live (archived, merged or hidden). */
      readonly categoryName: string | null;
    };

export interface ActivityRevisionView {
  readonly no: number;
  readonly action: ActivityRevisionAction;
  readonly at: string;
  /** `member`: an admin, named when identity can; `system`: the baseline of the migration. */
  readonly by: {
    readonly kind: 'member' | 'platform' | 'system';
    readonly displayName: string | null;
  };
  readonly reason: string | null;
  /** Empty for a baseline: it is where the history starts, not a change. */
  readonly changes: readonly ActivityChangeView[];
}

export interface BusinessActivityRevisionListOutput {
  /** Newest first. */
  readonly items: readonly ActivityRevisionView[];
  /** The `after` of the next page (a revision number), or null on the last page. */
  readonly next: number | null;
}

export type BusinessActivityRevisionListFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'business-activity.not-found' }
  | ValidationFailure;

export interface BusinessActivityRevisionListDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activities: Pick<BusinessActivityRepository, 'findById'>;
  readonly activityReader: Pick<BusinessActivityReader, 'revisions'>;
  readonly treeReader: Pick<CategoryTreeReader, 'nodes'>;
  readonly policy: Pick<CatalogMarketPolicy, 'locales'>;
  readonly actors: ChangeActorSource;
}

/**
 * `business-activity.revision-list` (business activities v2, phase 2): the history of one
 * activity's definition for the History card, newest first. Each revision carries who, when, the
 * action, the reason (a deactivation) and its changes against the revision before it: status and
 * description, category branches added and removed (named in the Market's default locale) and
 * names per locale. Keyset paged by `after` (the revision number the last page ended on), `limit`
 * 1 to 50 (default 20). The author is named through identity's change-actors rule. Rule
 * `catalog.business-activity.read`, admin population.
 */
export class BusinessActivityRevisionList extends UseCase<
  Record<string, unknown>,
  BusinessActivityRevisionListOutput,
  BusinessActivityRevisionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.business-activity-revision-list',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_READ.key] },
  };

  readonly #logger = new Logger('BusinessActivityRevisionList');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BusinessActivityRevisionListDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<BusinessActivityRevisionListOutput, BusinessActivityRevisionListFailure>> {
    const result = await this.#list(context, input);
    this.#logger.log({
      msg: 'catalog.business-activity-revision-list',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #list(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<BusinessActivityRevisionListOutput, BusinessActivityRevisionListFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['activityId', 'after', 'limit']);
    if (!body.ok) return body;
    const id = activityIdOf(body.value['activityId'], 'activityId');
    if (!id.ok) return err({ code: 'business-activity.not-found' });
    const limit = intOf(body.value['limit'], ACTIVITY_REVISION_PAGE_DEFAULT);
    if (limit === null || limit < 1 || limit > ACTIVITY_REVISION_PAGE_MAX) {
      return invalid('limit', 'range');
    }
    let after: number | null = null;
    if (body.value['after'] !== undefined) {
      after = intOf(body.value['after'], null);
      if (after === null || after < 1) return invalid('after', 'format');
    }
    const { market } = context;
    const read = await this.deps.unitOfWork.run<
      {
        readonly rows: readonly ActivityRevisionRecord[];
        readonly names: ReadonlyMap<string, string> | null;
      },
      { readonly code: 'business-activity.not-found' }
    >(
      market,
      async () => {
        const found = await this.deps.activities.findById(market, id.value);
        if (found === null) return err({ code: 'business-activity.not-found' } as const);
        // One more than the page shows the next page, one more again is the base of the last.
        const rows = await this.deps.activityReader.revisions(market, id.value, after, limit + 2);
        const tree = await activityTreeOf(market, this.deps);
        const names =
          tree === null ? null : new Map<string, string>(tree.live.map((c) => [c.id, c.name]));
        return ok({ rows, names });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { rows, names } = read.value;
    const page = rows.slice(0, limit);
    const next = rows.length > limit ? (page[page.length - 1]?.revisionNo ?? null) : null;

    const labels = new Map<string, { kind: 'member' | 'platform'; displayName: string | null }>();
    const accountIds = [
      ...new Set(
        page.flatMap((row) => (row.authorAccountId === null ? [] : [row.authorAccountId])),
      ),
    ];
    try {
      for (let start = 0; start < accountIds.length; start += ACTOR_BATCH) {
        const batch = await this.deps.actors.labelsOf(
          context,
          accountIds.slice(start, start + ACTOR_BATCH),
        );
        for (const [accountId, label] of batch) labels.set(accountId, label);
      }
    } catch {
      return err({ code: 'access.unavailable' });
    }

    const items = page.map((row, index): ActivityRevisionView => {
      const base = rows[index + 1] ?? null;
      const changes =
        row.action === 'baseline'
          ? []
          : activityChanges(base, row).map((change): ActivityChangeView =>
              change.field === 'category'
                ? { ...change, categoryName: names?.get(change.categoryId) ?? null }
                : change,
            );
      const label = row.authorAccountId === null ? null : labels.get(row.authorAccountId);
      return {
        no: row.revisionNo,
        action: row.action,
        at: row.createdAt.toString(),
        by:
          row.authorAccountId === null
            ? { kind: 'system', displayName: null }
            : { kind: label?.kind ?? 'member', displayName: label?.displayName ?? null },
        reason: row.reason,
        changes,
      };
    });
    return ok({ items, next });
  }
}

/** A whole number from a query string or a number; `fallback` when absent; null when not one. */
function intOf(raw: unknown, fallback: number | null): number | null {
  if (raw === undefined) return fallback;
  const text = typeof raw === 'number' ? String(raw) : raw;
  if (typeof text !== 'string' || !/^\d{1,9}$/.test(text)) return null;
  return Number(text);
}
