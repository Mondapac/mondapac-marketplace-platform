import { err, isActingAsSeller, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { SellerSessionSignedOut } from '../../domain/events';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { endActingSessions } from '../acting/end-acting-sessions';
import type { ActingSessionRepository } from '../ports/acting-session.repository';
import type { SessionRepository } from '../ports/session.repository';

export type SignOutOutput = { readonly code: 'signed-out' };
export type SignOutFailure = { readonly code: 'access.denied' };

export interface SignOutDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sessions: SessionRepository;
  readonly outbox: OutboxWriter;
  readonly clock: Clock;
  /** SEL-08: signing out of an acting session closes the opening. */
  readonly acting: ActingSessionRepository;
  readonly audit: AuditWriter;
}

/**
 * Sign-out (identity design 3.5; brief s5): revokes the actor's own session, the one the request
 * was authenticated with, with the reason `sign-out`. Rule `own-resources`, allowed for a seller
 * that is not approved (the allow-list of 5.2). A session already revoked by a concurrent
 * request answers the same: the result is the same. The controller clears the cookie. A seller-side
 * member's sign-out records `identity.seller-session-signed-out.v1` in the same unit, so the phone
 * notifications turned on with that session end too.
 *
 * For an admin inside a seller's panel (SEL-08, ADR-0088) it closes that opening, with its audit
 * row, and touches no session of the seller or of the admin.
 */
export class SignOut extends UseCase<Record<string, never>, SignOutOutput, SignOutFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.sign-out',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'allow',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SignOutDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<SignOutOutput, SignOutFailure>> {
    const { market, actor } = context;
    // The gate admits only an authenticated actor under own-resources.
    if (actor.kind !== 'authenticated') return err({ code: 'access.denied' });
    await this.deps.unitOfWork.run(market, async () => {
      const now = this.deps.clock.now();
      const { sessionId, accountId } = actor;
      if (isActingAsSeller(actor)) {
        await endActingSessions(this.deps, context, { id: sessionId }, 'closed', now);
        return ok(undefined);
      }
      const ended = await this.deps.sessions.revoke(context, sessionId, accountId, 'sign-out', now);
      if (ended && actor.population === 'seller' && actor.sellerId !== null) {
        await this.deps.outbox.append(context, [
          SellerSessionSignedOut.record({
            aggregateId: sessionId,
            // A session has no version; its sign-out happens once.
            aggregateVersion: 1,
            occurredAt: now,
            payload: { sessionId, accountId, sellerId: actor.sellerId },
          }),
        ]);
      }
      return ok(undefined);
    });
    return ok({ code: 'signed-out' });
  }
}
