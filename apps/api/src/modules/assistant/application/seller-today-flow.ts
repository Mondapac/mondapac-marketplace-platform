import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AssistantDependencies } from './assistant-dependencies';
import type { TodayOfferFacts, TodayStockFacts } from './ports/seller-today';
import { currentSellerSettings, featuresOf, isActingAs, sellerCallerOf } from './seller-caller';

// The Today card of the seller assistant (design section 7, build phase 3): fixed counts the server
// reads from the seller's own Offers and stock when the panel opens. No model is called and nothing
// is written or counted against the month's messages; the plan's `today` feature and the Market's
// switches decide whether the card is offered.

/** Reads of the card one seller may make in 10 minutes (the panel asks once per open). */
export const TODAY_READS_PER_10_MINUTES = 30;

export interface SellerTodayView {
  /** The seller's Offers; null when the seller may not read them. */
  readonly offers: TodayOfferFacts | null;
  /** Stock units low or out; null when the seller may not read stock. */
  readonly stock: TodayStockFacts | null;
  /** When the counts were read (ISO instant). */
  readonly asOf: string;
}

export type SellerTodayFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.acting-as-refused' }
  | { readonly code: 'assistant.off' }
  | { readonly code: 'assistant.not-in-plan' }
  | { readonly code: 'assistant.feature-off' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'assistant.unavailable' };

export async function viewSellerToday(
  deps: AssistantDependencies,
  context: CallContext,
): Promise<Result<SellerTodayView, SellerTodayFailure>> {
  const caller = sellerCallerOf(context);
  if (caller === null) return err({ code: 'access.denied' });
  if (isActingAs(context)) return err({ code: 'access.acting-as-refused' });
  const { market } = context;
  const settingsRead = await deps.unitOfWork.run(
    market,
    async () => ok((await currentSellerSettings(deps, market)).settings),
    { readOnly: true },
  );
  if (!settingsRead.ok) return err({ code: 'assistant.unavailable' });
  if (!settingsRead.value.enabled) return err({ code: 'assistant.off' });
  // Outside any unit: the entitlement is another module's facade.
  const grant = await deps.sellerEntitlements.own(context);
  if (grant === null) return err({ code: 'assistant.not-in-plan' });
  if (!featuresOf(settingsRead.value, grant).includes('today')) {
    return err({ code: 'assistant.feature-off' });
  }
  try {
    const counted = await deps.limits.count(`seller-today:${caller.sellerId}`);
    if (counted.count > TODAY_READS_PER_10_MINUTES) {
      return err({ code: 'request.throttled', retryAfterSeconds: counted.retryAfterSeconds });
    }
  } catch {
    return err({ code: 'assistant.unavailable' });
  }
  const facts = await deps.sellerToday.facts(context);
  if (!facts.ok) return err({ code: 'assistant.unavailable' });
  return ok({
    offers: facts.value.offers,
    stock: facts.value.stock,
    asOf: deps.clock.now().toString(),
  });
}
