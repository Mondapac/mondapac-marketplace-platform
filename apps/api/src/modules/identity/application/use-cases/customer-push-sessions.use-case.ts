import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CustomerPushSession } from '../../contracts/identity.facade';
import { hasActingAsMarker } from '../access/session-authenticator';
import type { AccountRepository } from '../ports/account.repository';
import type { SessionRepository } from '../ports/session.repository';

/** The most sessions one call may ask about; more is a mistake of the caller. */
export const MAX_CUSTOMER_PUSH_SESSIONS = 100;

export type CustomerPushSessionsFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface CustomerPushSessionsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sessions: SessionRepository;
  readonly accounts: AccountRepository;
}

/**
 * `customerPushSessions` (marketing plan PR 5.5): which of the given customer sessions may still get
 * a marketing notification on the device they were opened on. Rule `system`; `notifications` asks
 * right before every send. A session is answered only when it exists, is the account's own
 * `customer` session without an acting-as marker, was **not revoked** (sign-out here or elsewhere, a
 * new password, a suspension) and the account is active. One that only ran out still counts, as in
 * {@link OrderAlertSessions}: the customer did not sign out, and the consent is asked on its own.
 *
 * Nothing is cached. A failed read is `access.unavailable`, never a guess, so a caller neither sends
 * nor deletes on it. Logs counts only.
 */
export class CustomerPushSessions extends UseCase<
  { readonly sessions: readonly CustomerPushSession[] },
  ReadonlySet<Id<'Session'>>,
  CustomerPushSessionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.customer-push-sessions',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('CustomerPushSessions');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerPushSessionsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly sessions: readonly CustomerPushSession[] },
  ): Promise<Result<ReadonlySet<Id<'Session'>>, CustomerPushSessionsFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    if (input.sessions.length > MAX_CUSTOMER_PUSH_SESSIONS) {
      throw new RangeError('customerPushSessions: too many sessions in one call');
    }
    if (input.sessions.length === 0) return ok(new Set());
    const { market } = context;
    try {
      return await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.allowed(market, input.sessions)),
        { readOnly: true },
      );
    } catch (error) {
      this.#logger.error({
        msg: 'identity.customer-push-sessions.unavailable',
        count: input.sessions.length,
        marketId: market.marketId,
        correlationId: context.correlationId,
        cause: error instanceof Error ? error.name : 'unknown',
      });
      return err({ code: 'access.unavailable' });
    }
  }

  private async allowed(
    market: MarketContext,
    asked: readonly CustomerPushSession[],
  ): Promise<ReadonlySet<Id<'Session'>>> {
    const active = new Set<Id<'Account'>>();
    for (const accountId of new Set(asked.map((one) => one.accountId))) {
      const account = await this.deps.accounts.findById(market, accountId);
      if (account?.state.population === 'customer' && account.state.status === 'active') {
        active.add(accountId);
      }
    }
    const allowed = new Set<Id<'Session'>>();
    for (const one of asked) {
      if (!active.has(one.accountId)) continue;
      const session = await this.deps.sessions.findById(market, one.sessionId);
      if (
        session !== null &&
        session.accountId === one.accountId &&
        session.population === 'customer' &&
        session.revokedAt === null &&
        !hasActingAsMarker(session)
      ) {
        allowed.add(session.id);
      }
    }
    return allowed;
  }
}
