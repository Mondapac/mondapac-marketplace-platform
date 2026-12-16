import type { Logger } from '@nestjs/common';
import type { CallContext, Clock } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AccessDeclaration, PermissionKey } from '../../../../platform/authz';
import type { EffectiveKeyResolver } from '../access/effective-keys';
import type { AccountRepository } from '../ports/account.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { InvitationRepository } from '../ports/invitation.repository';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { ThrottleRepository } from '../ports/throttle.repository';
import type { GrantSubject } from '../roles/granting';
import { isActingAsSession } from '../sellers/access-decision-reads';

/**
 * The key of the agents module that issues and revokes join codes (ADR-0045 decision 3; agents
 * phase 2 B1, part 3a): owned and registered by `agents`, so it is named here as a value, as
 * `CUSTOMER_EMAIL_CHANGE_KEY` is. The agent invitation is issued and revoked only together with
 * its join code, by the caller holding this key.
 */
export const AGENTS_CODES_ISSUE_KEY = 'agents.codes.issue' as PermissionKey;

/** The keys every agent invitation use case re-reads in its unit. */
export const AGENT_INVITATION_RULE_KEYS = [AGENTS_CODES_ISSUE_KEY] as const;
/** The rule of every agent invitation use case. */
export const AGENT_INVITATION_RULE: AccessDeclaration['rule'] = {
  kind: 'permissions',
  allOf: AGENT_INVITATION_RULE_KEYS,
};

export interface AgentInvitationDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly grants: RoleGrantReader;
  readonly effectiveKeys: EffectiveKeyResolver;
  readonly invitations: InvitationRepository;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
}

/** An admin session of this Market that is not acting as someone else, or null. */
export function issuingAdmin(context: CallContext): GrantSubject | null {
  const { actor } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') return null;
  if (isActingAsSession(actor)) return null;
  return { accountId: actor.accountId, population: 'admin', sellerId: null };
}

/** Ids and codes only: never the address (P 12.3). */
export function logOutcome(
  logger: Logger,
  msg: string,
  context: CallContext,
  outcome: string,
  invitationId: string | null,
): void {
  logger.log({
    msg,
    outcome,
    ...(invitationId === null ? {} : { invitationId }),
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}
