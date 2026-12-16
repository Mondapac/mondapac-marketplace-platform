import { err, ok } from '@mondapac/shared-kernel';
import type { MarketContext, Result } from '@mondapac/shared-kernel';
import type { BusinessIdentifierSchemes } from '../application/ports/business-identifier-scheme';
import type {
  BusinessIdentifierCheck,
  BusinessIdentifierRefusal,
  CheckedBusinessIdentifier,
} from '../contracts/business-identifier-check';
import { parseBusinessIdentifier } from '../domain/business-identifier';

/** {@link BusinessIdentifierCheck} on the Market's scheme, through the domain's parser. */
export class SchemeBusinessIdentifierCheck implements BusinessIdentifierCheck {
  constructor(private readonly schemes: BusinessIdentifierSchemes) {}

  check(
    market: MarketContext,
    raw: unknown,
  ): Result<CheckedBusinessIdentifier, BusinessIdentifierRefusal> {
    const rules = this.schemes.schemeOf(market);
    if (rules === null) return err('identifier.unavailable');
    const parsed = parseBusinessIdentifier(raw, rules);
    if (!parsed.ok) return err(parsed.error);
    return ok({
      scheme: parsed.value.scheme,
      value: parsed.value.value,
      display: rules.display(parsed.value.value),
    });
  }
}
