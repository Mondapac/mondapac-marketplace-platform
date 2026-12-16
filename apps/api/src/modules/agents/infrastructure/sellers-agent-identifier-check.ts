import { err, ok } from '@mondapac/shared-kernel';
import type { MarketContext, Result } from '@mondapac/shared-kernel';
import type { BusinessIdentifierCheck } from '../../sellers';
import type {
  AgentIdentifierCheck,
  CheckedIdentifier,
} from '../application/ports/agent-identifiers';

/** {@link AgentIdentifierCheck} on sellers' Market schemes. The value is never logged. */
export class SellersAgentIdentifierCheck implements AgentIdentifierCheck {
  constructor(private readonly sellers: BusinessIdentifierCheck) {}

  check(
    market: MarketContext,
    raw: unknown,
  ): Result<
    CheckedIdentifier,
    'identifier.format' | 'identifier.checksum' | 'identifier.unavailable'
  > {
    const checked = this.sellers.check(market, raw);
    if (!checked.ok) return err(checked.error);
    return ok({ scheme: checked.value.scheme, value: checked.value.value });
  }
}
