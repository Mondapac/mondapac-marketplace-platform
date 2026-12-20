import type { ContentFilter } from '../../../../platform/content-filter/content-filter';
import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BUSINESS_ACTIVITY_EDIT } from '../../contracts/permissions';
import { parseActivityContent, settleChecklist } from '../../domain/business-activity';
import { checkLinkedCategories } from '../business-activities/activity-categories';
import {
  activityIdOf,
  adminAccountOf,
  closedInput,
  invalidFields,
  refuseClaimWords,
  revisionOf,
  statusOf,
  versionOf,
  viewOf,
  type BusinessActivityView,
  type ClaimWordFailure,
  type ValidationFailure,
} from '../business-activities/business-activity-views';
import type { BusinessActivityRepository } from '../ports/business-activity.repository';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import type { ClaimTextMatcher } from '../ports/claim-text-matcher';
import type { SellerActivityReader } from '../ports/seller-activity.reader';

export interface BusinessActivityEditInput {
  readonly activityId?: unknown;
  /** The version the admin saw. */
  readonly version?: unknown;
  readonly status?: unknown;
  readonly names?: unknown;
  readonly description?: unknown;
  readonly categoryIds?: unknown;
  /** The review checklist; left out keeps the stored one. */
  readonly reviewChecklist?: unknown;
}

export type BusinessActivityEditFailure =
  | ClaimWordFailure
  | { readonly code: 'access.denied' }
  | { readonly code: 'business-activity.not-found' }
  | { readonly code: 'business-activity.name-taken' }
  | { readonly code: 'business-activity.in-use' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'conflict.stale' }
  | ValidationFailure;

export interface BusinessActivityEditDependencies {
  /** The Market's content filter: public text with a blocked term is refused. */
  readonly contentFilter: ContentFilter;
  readonly unitOfWork: UnitOfWork;
  readonly activities: BusinessActivityRepository;
  readonly treeReader: CategoryTreeReader;
  readonly policy: CatalogMarketPolicy;
  readonly matcher: ClaimTextMatcher;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** Whether sellers carry the activity: an edit may not turn off an activity in use. */
  readonly sellerActivities: Pick<SellerActivityReader, 'usageOf'>;
}

const EDIT_KEYS = [
  'activityId',
  'version',
  'status',
  'names',
  'description',
  'categoryIds',
  'reviewChecklist',
] as const;

/**
 * `business-activity.edit` (catalog business-activity package): an admin replaces the content of an
 * activity (names, description, linked category branches) and sets it active or inactive. Rule:
 * the key `catalog.business-activity.edit` and the admin population. The request is the whole
 * content (a field left out is cleared; `status` and `reviewChecklist` left out keep theirs) and the version the admin saw;
 * a later version is `conflict.stale`. The code never changes. Claim words and category levels are
 * checked as in `business-activity.create`. Turning an activity off here is allowed only while no
 * seller carries it (`business-activity.in-use`): otherwise `business-activity.deactivate` moves
 * the sellers first (ADR-0040 obligation 2). Every save appends an `edited` revision.
 */
export class BusinessActivityEdit extends UseCase<
  BusinessActivityEditInput,
  { readonly activity: BusinessActivityView },
  BusinessActivityEditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.business-activity-edit',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_EDIT.key] },
  };

  readonly #logger = new Logger('BusinessActivityEdit');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BusinessActivityEditDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BusinessActivityEditInput,
  ): Promise<Result<{ readonly activity: BusinessActivityView }, BusinessActivityEditFailure>> {
    const result = await this.#edit(context, input);
    this.#logger.log({
      msg: 'catalog.business-activity-edit',
      code: result.ok ? 'edited' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #edit(
    context: CallContext,
    input: BusinessActivityEditInput,
  ): Promise<Result<{ readonly activity: BusinessActivityView }, BusinessActivityEditFailure>> {
    const accountId = adminAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, EDIT_KEYS);
    if (!body.ok) return body;
    const id = activityIdOf(body.value['activityId'], 'activityId');
    if (!id.ok) return err({ code: 'business-activity.not-found' });
    const version = versionOf(body.value['version']);
    if (!version.ok) return version;
    const { market } = context;
    const locales = this.deps.policy.locales(market);
    const content = parseActivityContent(
      body.value,
      {
        required: locales.default,
        supported: locales.supported,
      },
      (text) => this.deps.contentFilter.isBlocked(market, text),
    );
    if (!content.ok) return invalidFields(content.error);
    let status = null;
    if (body.value['status'] !== undefined) {
      const parsed = statusOf(body.value['status'], 'status');
      if (!parsed.ok) return parsed;
      status = parsed.value;
    }
    const claim = await refuseClaimWords(this.deps.matcher, context, content.value);
    if (claim !== null) return err(claim);
    const { activities } = this.deps;
    // The sellers module opens its own units, so this is read before the unit opens.
    let carried = false;
    if (status === 'inactive') {
      const usage = await this.deps.sellerActivities.usageOf(context, [id.value]);
      if (!usage.ok) return err({ code: 'access.unavailable' });
      carried = (usage.value.get(id.value)?.sellerCount ?? 0) > 0;
    }

    try {
      return await this.deps.unitOfWork.run<
        { readonly activity: BusinessActivityView },
        BusinessActivityEditFailure
      >(market, async () => {
        const found = await activities.findById(market, id.value);
        if (found === null) return err({ code: 'business-activity.not-found' } as const);
        if (found.version !== version.value) return err({ code: 'conflict.stale' } as const);
        if (carried && found.status === 'active') {
          return err({ code: 'business-activity.in-use' } as const);
        }
        const categories = await checkLinkedCategories(
          market,
          content.value.categoryIds,
          this.deps,
        );
        if (!categories.ok) return categories;
        const next = {
          ...found,
          status: status ?? found.status,
          description: content.value.description,
          names: content.value.names,
          categoryIds: content.value.categoryIds,
          reviewChecklist:
            content.value.reviewChecklist === null
              ? found.reviewChecklist
              : settleChecklist(content.value.reviewChecklist, found.reviewChecklist, () =>
                  this.deps.ids.next<'ActivityChecklistItem'>(),
                ),
          updatedAt: this.deps.clock.now(),
          version: found.version + 1,
        };
        const saved = await activities.save(
          market,
          next,
          found.version,
          revisionOf(this.deps, accountId, 'edited'),
        );
        if (saved !== null) {
          // The code of an existing activity never changes, so only a name can collide.
          return err({ code: 'business-activity.name-taken' } as const);
        }
        return ok({ activity: viewOf(next) });
      });
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }
}
