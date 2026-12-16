import type { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { Invitation } from '../../domain/invitation';
import { reservationVerdict } from '../../domain/throttle';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { InvitationRepository } from '../ports/invitation.repository';
import type { OpaqueTokens } from '../ports/second-factor-tokens';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { ThrottleCounter, ThrottleRepository } from '../ports/throttle.repository';
import { acceptableAgentInvitation } from '../second-factor/invitation-lookup';

/** What the agent join's lookup reads (ADR-0045 decision 3; agents phase 2 B1, part 3b). */
export interface AgentJoinLookupDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly invitations: InvitationRepository;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly invitationTokens: OpaqueTokens;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
}

/** The outcome of {@link lookUpAgentJoinInvitation}. */
export type AgentJoinLookup =
  | { readonly kind: 'throttled'; readonly retryAfterSeconds: number }
  | { readonly kind: 'rejected' }
  | {
      readonly kind: 'found';
      readonly invitationId: Id<'Invitation'>;
      /** The address as typed and normalised: personal data, never logged. */
      readonly email: { readonly typed: string; readonly normalized: string };
    };

/**
 * Reads the agent invitation of a link token in one short unit (identity design 3.4, HF3 as the
 * admin acceptance): the request is counted on `sign-in.origin`; only a dispatched, pending,
 * unexpired invitation of kind `agent`, read through `findAgentInvitationByTokenHash` (never an
 * admin, seller-owner or staff invitation), is `found`, and only then, when `release` says so,
 * the count is given back. Anything else stays counted, so guessing tokens is bounded per origin.
 * `check` runs inside the unit on a found invitation (in-memory work only): a refusal it answers
 * keeps the count.
 */
export async function lookUpAgentJoinInvitation<R>(
  deps: AgentJoinLookupDependencies,
  context: CallContext,
  input: { readonly token: string; readonly origin: string },
  check: (invitation: Invitation) => R | null,
): Promise<Result<AgentJoinLookup | { readonly kind: 'checked'; readonly refusal: R }, never>> {
  const { market } = context;
  const { throttles, keys, policy } = deps;
  const tokenHash =
    typeof input.token === 'string' ? deps.invitationTokens.hashOf(input.token) : null;
  const counter: ThrottleCounter = {
    kind: 'sign-in.origin',
    keyHash: keys.origin(market, input.origin),
    accountKey: null,
    rule: policy.signInThrottles(market).origin,
  };
  type Looked = AgentJoinLookup | { readonly kind: 'checked'; readonly refusal: R };
  return deps.unitOfWork.run<Looked, never>(market, async (): Promise<Result<Looked, never>> => {
    const now = deps.clock.now();
    const [reservation] = await throttles.reserve(market, [counter], now);
    const verdict = reservationVerdict([{ reservation: reservation!, rule: counter.rule }], now);
    if (!verdict.allowed) {
      return ok({ kind: 'throttled' as const, retryAfterSeconds: verdict.retryAfterSeconds });
    }
    const invitation =
      tokenHash === null
        ? null
        : await deps.invitations.findAgentInvitationByTokenHash(market, tokenHash);
    if (!acceptableAgentInvitation(invitation, now)) return ok({ kind: 'rejected' as const });
    const refusal = check(invitation);
    if (refusal !== null) return ok({ kind: 'checked' as const, refusal });
    // A usable token is not a guess.
    await throttles.release(market, [reservation!]);
    const email = invitation.state.email!;
    return ok({
      kind: 'found' as const,
      invitationId: invitation.state.id,
      email: { typed: email.typed, normalized: email.normalized },
    });
  });
}

/** Ids and codes only: never the token, the secret, a code, the name or the address (P 12.3). */
export function logJoin(
  logger: Logger,
  msg: string,
  context: CallContext,
  fields: Record<string, string>,
): void {
  logger.log({
    msg,
    ...fields,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}
