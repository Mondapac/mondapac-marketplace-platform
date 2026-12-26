import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { CommissionPayoutsReportingFacade } from '../../commission-payouts';
import {
  MAX_RANKED_DISCOUNTS,
  type DiscountCostKind,
  type PromotionsReportingFacade,
} from '../../promotions';
import type { WalletReportingFacade } from '../../wallet';
import type { DiscountSources } from '../application/ports/discount-sources';
import type {
  CodeKind,
  CreditTotals,
  DiscountKind,
  DiscountTotals,
  RewardTotals,
} from '../domain/discount-cost';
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
 * {@link DiscountSources} on promotions' `discountCost` and `codePromotions`, the seller ledger's
 * `commissionRewardCost` and the wallet's `pointsCreditCost`. A refusal of the key passes through (the
 * dashboard leaves the section out); anything else is `access.unavailable`.
 */
export class FacadeDiscountSources implements DiscountSources {
  constructor(
    private readonly promotions: Pick<PromotionsReportingFacade, 'discountCost' | 'codePromotions'>,
    private readonly ledger: Pick<CommissionPayoutsReportingFacade, 'commissionRewardCost'>,
    private readonly wallet: Pick<WalletReportingFacade, 'pointsCreditCost'>,
  ) {}

  async totalsOf(
    context: CallContext,
    currency: string,
    window: InstantWindow,
  ): Promise<Result<DiscountTotals, SourceFailure>> {
    const answer = await this.promotions.discountCost(context, { window, currency });
    if (!answer.ok) return err(failureOf(answer.error));
    const { kept, byKind, codes, points, released } = answer.value;
    return ok({
      kept: { ...kept },
      byKind: byKind.map((row) => ({ ...row, kind: DISCOUNT_KIND_OF[row.kind] })),
      codes: { ...codes },
      points: { ...points },
      released: { ...released },
      // promotions does not know refunds: until reporting's own rows are complete they stay in.
      returned: null,
    });
  }

  async rewardsOf(
    context: CallContext,
    currency: string,
    window: InstantWindow,
  ): Promise<Result<RewardTotals, SourceFailure>> {
    const answer = await this.ledger.commissionRewardCost(context, { window, currency });
    return answer.ok ? answer : err(failureOf(answer.error));
  }

  async pointsCreditsOf(
    context: CallContext,
    currency: string,
    window: InstantWindow,
  ): Promise<Result<CreditTotals, SourceFailure>> {
    const answer = await this.wallet.pointsCreditCost(context, { window, currency });
    return answer.ok ? answer : err(failureOf(answer.error));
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
