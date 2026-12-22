import type { CallContext } from '@mondapac/shared-kernel';
import type { OffersOnSpecialQuery } from '../application/use-cases/offers-on-special.use-case';
import type { SpecialsInForceSystemQuery } from '../application/use-cases/specials-in-force-system.use-case';
import type { SpecialsInForceQuery } from '../application/use-cases/specials-in-force.use-case';
import type { PricingSpecialsFacade } from '../contracts/pricing-specials.facade';

/** Passes the caller's `CallContext` unchanged to the use case, so the gate runs. */
export class PricingSpecialsFacadeImplementation implements PricingSpecialsFacade {
  constructor(
    private readonly specials: SpecialsInForceQuery,
    private readonly specialsSystem: SpecialsInForceSystemQuery,
    private readonly onSpecial: OffersOnSpecialQuery,
  ) {}

  offersOnSpecial(context: CallContext) {
    return this.onSpecial.execute(context, {});
  }

  specialsInForce(
    context: CallContext,
    request: { readonly limit: number; readonly offset?: number },
  ) {
    // The one decision of the facade: which of the pair (the anonymous rule never admits the system
    // actor; search's showcase health job runs as it). The gate still checks the rule.
    const useCase = context.actor.kind === 'system' ? this.specialsSystem : this.specials;
    return useCase.execute(context, request);
  }
}
