import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_BUSINESS_ACTIVITY_VIEW } from '../../contracts/permissions';
import type {
  ActivityUsageCount,
  SellerBusinessActivityRepository,
} from '../ports/seller-business-activity.repository';

/** The most activities one call asks about. */
export const ACTIVITY_USAGE_MAX = 200;

export interface SellerActivityUsageInput {
  readonly activityIds: readonly string[];
}

/** One entry per requested activity; an activity no seller carries answers zeros. */
export type SellerActivityUsageMap = ReadonlyMap<Id<'BusinessActivity'>, ActivityUsageCount>;

export type SellerActivityUsageFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly code: 'sellers.unavailable' };

export interface SellerActivityUsageDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly businessActivities: SellerBusinessActivityRepository;
}

/**
 * `sellers.seller-activity-usage` (business activities v2, phase 1): per requested activity (at
 * most 200, refused whole above), how many sellers carry it and how many have it as their main
 * one. Admin population with `sellers.business-activity.view`. The counts only: no seller is named.
 * One read-only unit on `sellers`' own rows; a read error is `sellers.unavailable`.
 */
export class SellerActivityUsage extends UseCase<
  SellerActivityUsageInput,
  SellerActivityUsageMap,
  SellerActivityUsageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.seller-activity-usage',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_ACTIVITY_VIEW.key] },
  };

  readonly #logger = new Logger('SellerActivityUsage');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerActivityUsageDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SellerActivityUsageInput,
  ): Promise<Result<SellerActivityUsageMap, SellerActivityUsageFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const raw = input?.activityIds;
    if (!Array.isArray(raw) || raw.length > ACTIVITY_USAGE_MAX) {
      return err({ code: 'validation.failed', fields: [{ path: 'activityIds', code: 'invalid' }] });
    }
    const ids = new Set<Id<'BusinessActivity'>>();
    for (const value of raw as unknown[]) {
      const parsed = typeof value === 'string' ? parseId<'BusinessActivity'>(value) : null;
      if (parsed === null || !parsed.ok)
        return err({
          code: 'validation.failed',
          fields: [{ path: 'activityIds', code: 'invalid' }],
        });
      ids.add(parsed.value);
    }
    try {
      const read = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.businessActivities.usage(market, [...ids])),
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'sellers.unavailable' });
      return ok(
        new Map(
          [...ids].map(
            (id) => [id, read.value.get(id) ?? { sellerCount: 0, mainSellerCount: 0 }] as const,
          ),
        ),
      );
    } catch {
      this.#logger.warn({
        msg: 'sellers.seller-activity-usage',
        code: 'read-failed',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' });
    }
  }
}
