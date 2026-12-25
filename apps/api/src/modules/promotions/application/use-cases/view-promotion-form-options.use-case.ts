import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import { CODE_WARNING_BPS } from '../../domain/promotion';
import { adminAccountId } from '../caller';
import type { PromotionsFailure } from '../failures';
import { activeSettings } from '../market-switch';
import type { PromotionsDependencies } from '../promotions-dependencies';

/** What the admin form of a promotion says before anything is saved: the Market's own limits. */
export interface PromotionFormOptions {
  readonly currency: string;
  readonly timeZone: string;
  /** Platform money stays in test mode until the Market's tax ruling is confirmed. */
  readonly testModeOnly: boolean;
  /** Whether the Market has gifts with purchase. */
  readonly gifts: boolean;
  readonly stepUpAbove: bigint;
  readonly sellerMaxDiscountBps: number;
  readonly codeWarningBps: number;
  readonly returningDays: number | null;
  readonly batchCodes: { readonly maxPerBatch: number; readonly maxPerPromotion: number } | null;
}

/** `promotions.view-promotion-form-options`: read by the create and edit form (manager). */
export class ViewPromotionFormOptions extends UseCase<
  Record<string, never>,
  PromotionFormOptions,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-promotion-form-options',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<PromotionFormOptions, PromotionsFailure>> {
    if (adminAccountId(context) === null) return err({ code: 'access.denied' });
    const switched = await activeSettings(this.deps, context);
    if (!switched.ok) return switched;
    const { currency, timeZone, rules, batchCodes } = switched.value;
    return ok({
      currency,
      timeZone,
      testModeOnly: !rules.gstRulingConfirmed,
      gifts: rules.giftWithPurchase === true,
      stepUpAbove: rules.platformBudgetStepUpMinor,
      sellerMaxDiscountBps: rules.sellerMaxDiscountBps,
      codeWarningBps: CODE_WARNING_BPS,
      returningDays: rules.customerGroupReturningDays ?? null,
      batchCodes:
        batchCodes === null
          ? null
          : { maxPerBatch: batchCodes.maxPerBatch, maxPerPromotion: batchCodes.maxPerPromotion },
    });
  }
}
