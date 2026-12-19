import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BUSINESS_ACTIVITY_READ } from '../../contracts/permissions';
import {
  activityIdOf,
  adminAccountOf,
  closedInput,
  type ValidationFailure,
} from '../business-activities/business-activity-views';
import { publishedProductsInScope } from '../business-activities/product-count';
import type { BusinessActivityReader } from '../ports/business-activity.reader';
import type { BusinessActivityRepository } from '../ports/business-activity.repository';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import type { SellerActivityReader } from '../ports/seller-activity.reader';

export interface BusinessActivityImpactInput {
  readonly activityId?: unknown;
}

/** What retiring an activity would touch; a count is null when it could not be read. */
export interface BusinessActivityImpactOutput {
  readonly impact: {
    readonly activityId: string;
    readonly status: 'active' | 'inactive';
    readonly sellerCount: number | null;
    /** Sellers whose MAIN activity it is: they need a replacement. */
    readonly mainSellerCount: number | null;
    readonly productCount: number | null;
    /** True when a replacement activity is required to retire it (or could not be ruled out). */
    readonly replacementRequired: boolean;
  };
}

export type BusinessActivityImpactFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'business-activity.not-found' }
  | ValidationFailure;

export interface BusinessActivityImpactDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activities: BusinessActivityRepository;
  readonly activityReader: BusinessActivityReader;
  readonly treeReader: CategoryTreeReader;
  readonly sellerActivities: SellerActivityReader;
}

/**
 * `business-activity.impact`: what making an activity inactive (or deleting it) would touch, for
 * the dialog that confirms it: sellers carrying it, sellers with it as their main one, published
 * products in its categories. Rule `catalog.business-activity.read`, admin population. Counts only.
 */
export class BusinessActivityImpact extends UseCase<
  BusinessActivityImpactInput,
  BusinessActivityImpactOutput,
  BusinessActivityImpactFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.business-activity-impact',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_READ.key] },
  };

  readonly #logger = new Logger('BusinessActivityImpact');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BusinessActivityImpactDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BusinessActivityImpactInput,
  ): Promise<Result<BusinessActivityImpactOutput, BusinessActivityImpactFailure>> {
    const result = await this.#impact(context, input);
    this.#logger.log({
      msg: 'catalog.business-activity-impact',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #impact(
    context: CallContext,
    input: BusinessActivityImpactInput,
  ): Promise<Result<BusinessActivityImpactOutput, BusinessActivityImpactFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['activityId']);
    if (!body.ok) return body;
    const id = activityIdOf(body.value['activityId'], 'activityId');
    if (!id.ok) return err({ code: 'business-activity.not-found' });
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const found = await this.deps.activities.findById(market, id.value);
        if (found === null) return ok(null);
        return ok({
          found,
          products: await publishedProductsInScope(market, this.deps, found),
        });
      },
      { readOnly: true },
    );
    if (!read.ok || read.value === null) return err({ code: 'business-activity.not-found' });
    const usage = await this.deps.sellerActivities.usageOf(context, [id.value]);
    const counts = usage.ok ? (usage.value.get(id.value) ?? null) : null;
    const main = counts?.mainSellerCount ?? null;
    return ok({
      impact: {
        activityId: id.value,
        status: read.value.found.status,
        sellerCount: counts?.sellerCount ?? null,
        mainSellerCount: main,
        productCount: read.value.products,
        replacementRequired: main === null || main > 0,
      },
    });
  }
}
