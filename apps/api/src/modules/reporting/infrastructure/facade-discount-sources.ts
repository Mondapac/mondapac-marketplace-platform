import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import {
  MAX_RANKED_DISCOUNTS,
  type DiscountCostKind,
  type PromotionsReportingFacade,
} from '../../promotions';
import type { DiscountSources } from '../application/ports/discount-sources';
import type { CodeKind, DiscountKind, DiscountTotals } from '../domain/discount-cost';
import type { InstantWindow } from '../domain/period';

export const DISCOUNT_KIND_OF: Readonly<Record<DiscountCostKind, DiscountKind>> = {
  PROMOTION: 'promotion',
  FIRST_ORDER: 'first-order',
  FREE_SHIPPING: 'free-shipping',
};

type SourceFailure = AccessDenied | { readonly code: 'access.unavailable' };

const failureOf = (error: { readonly code: string }): SourceFailure =>
  error.code.startsWith('access.') && error.code !== 'access.unavailable'
    ? (error as AccessDenied)
    : { code: 'access.unavailable' };

/**
 * {@link DiscountSources} on promotions' `discountCost` and `codePromotions`. A refusal of the key passes through (the
 * dashboard leaves the section out); anything else is `access.unavailable`.
 */
export class FacadeDiscountSources implements DiscountSources {
  constructor(
    private readonly promotions: Pick<PromotionsReportingFacade, 'discountCost' | 'codePromotions'>,
  ) {}

  async totalsOf(
    context: CallContext,
    currency: string,
    window: InstantWindow,
  ): Promise<Result<DiscountTotals, SourceFailure>> {
    const answer = await this.promotions.discountCost(context, { window, currency });
    if (!answer.ok) return err(failureOf(answer.error));
    const { kept, byKind, codes, released } = answer.value;
    return ok({
      kept: { ...kept },
      byKind: byKind.map((row) => ({ ...row, kind: DISCOUNT_KIND_OF[row.kind] })),
      codes: { ...codes },
      released: { ...released },
      // promotions does not know refunds: until reporting's own rows are complete they stay in.
      returned: null,
    });
  }

  async codeKinds(
    context: CallContext,
    keys: readonly string[],
  ): Promise<Result<ReadonlyMap<string, CodeKind>, SourceFailure>> {
    const kinds = new Map<string, CodeKind>();
    for (let start = 0; start < keys.length; start += MAX_RANKED_DISCOUNTS) {
      const answer = await this.promotions.codePromotions(context, {
        keys: keys.slice(start, start + MAX_RANKED_DISCOUNTS),
      });
      if (!answer.ok) return err(failureOf(answer.error));
      for (const [key, kind] of answer.value) kinds.set(key, kind);
    }
    return ok(kinds);
  }
}
