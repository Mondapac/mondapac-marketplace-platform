import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import { adminAccountId } from '../caller';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { parseInsideProducts, parseQuoteRequest, parseSimulatedCustomer } from '../quote-input';
import { quoteDraft, type PreviewResult } from '../draft-preview-flow';
import { quote } from '../quote-flow';

export type { PreviewResult };

/**
 * `promotions.preview-quote`: an admin tries a hypothetical cart against the live promotions of
 * the Market, calculated on the server (nothing is reserved, saved or charged). Test mode is the
 * default so that test-mode promotions show; refused while promotions are off. With `promotion`
 * (the fields of a create or an edit) the cart is priced as if that promotion were live now: the
 * "try a cart" of the form, before anything is saved.
 */
export class PreviewQuote extends UseCase<unknown, PreviewResult, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.preview-quote',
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
    input: unknown,
  ): Promise<Result<PreviewResult, PromotionsFailure>> {
    if (adminAccountId(context) === null) return err({ code: 'access.denied' });
    const settings = this.deps.policy.settings(context.market);
    if (settings === null) return err({ code: 'promotions.unavailable' });
    const request = parseQuoteRequest(input, settings.currency, { testMode: true });
    if (!request.ok) return err({ code: 'validation.failed', fields: request.error });
    // The customer facts an admin may state to see a segment or follower promotion work.
    const raw =
      typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
    const customer = parseSimulatedCustomer(raw.customer);
    if (!customer.ok) return err({ code: 'validation.failed', fields: customer.error });
    if (raw.promotion !== undefined && raw.promotion !== null) {
      const inside = parseInsideProducts(raw.insideProductIds);
      if (!inside.ok) return err({ code: 'validation.failed', fields: inside.error });
      return quoteDraft(this.deps, context, {
        request: request.value,
        customer: customer.value,
        promotion: raw.promotion,
        promotionId: raw.promotionId,
        insideProductIds: inside.value,
      });
    }
    const priced = await quote(this.deps, context, request.value, true, customer.value);
    return priced.ok ? ok({ ...priced.value, draft: null }) : priced;
  }
}
