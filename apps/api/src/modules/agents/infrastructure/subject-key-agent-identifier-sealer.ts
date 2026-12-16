import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { fieldLabel } from '../../../platform/subject-keys/labels';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type {
  AgentIdentifierSealer,
  CheckedIdentifier,
} from '../application/ports/agent-identifiers';

/** The label an agent's business identifier is sealed under (platform subject keys, PF 4 row 3). */
export const AGENT_IDENTIFIER_LABEL = fieldLabel('agents.agent.identifier');

/**
 * {@link AgentIdentifierSealer} on the platform `SubjectKeyService`: the subject is the agent
 * account (its key is identity's, created with the account at the join), so erasing the account
 * makes the identifier unreadable. Only the normalised value is sealed; the scheme is a clear
 * column beside it.
 */
export class SubjectKeyAgentIdentifierSealer implements AgentIdentifierSealer {
  constructor(private readonly keys: SubjectKeyService) {}

  seal(
    market: MarketContext,
    accountId: Id<'Account'>,
    identifier: CheckedIdentifier,
  ): Promise<Result<string, { readonly code: 'subject-key.destroyed' }>> {
    return this.keys.encrypt(market, accountId, AGENT_IDENTIFIER_LABEL, identifier.value);
  }
}
