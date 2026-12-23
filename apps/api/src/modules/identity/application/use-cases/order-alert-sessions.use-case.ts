import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { OrderAlertSession } from '../../contracts/identity.facade';
import { holdsEvery, type EffectiveKeyResolver } from '../access/effective-keys';
import { hasActingAsMarker } from '../access/session-authenticator';
import type { AccountRepository } from '../ports/account.repository';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import type { SellerAccessRepository } from '../ports/seller-access.repository';
import type { SellerMembershipRepository } from '../ports/seller-team.repository';
import type { SessionRepository } from '../ports/session.repository';

/**
 * The seller key a member must hold to be told about orders on their phone (Web Push). identity
 * does not import ordering, so the key is written here; a contract spec checks it equals
 * ordering's declaration (`ORDERING_SELLER_ORDER_VIEW`).
 */
export const ORDER_ALERT_KEY = 'ordering.seller-order.view';

/** The most sessions one call may ask about; more is a mistake of the caller. */
export const MAX_ORDER_ALERT_SESSIONS = 500;

export type OrderAlertSessionsFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface OrderAlertSessionsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sessions: SessionRepository;
  readonly accounts: AccountRepository;
  readonly memberships: SellerMembershipRepository;
  readonly sellerAccess: SellerAccessRepository;
  readonly grants: RoleGrantReader;
  readonly effectiveKeys: EffectiveKeyResolver;
}

/**
 * `orderAlertSessions` (Web Push, panel sound phase 2): which of the given seller sessions may
 * still be told about the seller's orders. Rule `system`; `notifications` asks before every send
 * and after every change of access. A session is answered only when all of this holds now:
 *
 * - it exists, is the account's and the seller's own `seller` session, carries no acting-as
 *   marker and was **not revoked**. Any revocation counts: sign-out, sign-out elsewhere, a
 *   password or second factor change, removal from the team, a suspended seller. One that only ran
 *   out (idle or absolute expiry) still counts, because a phone has to ring overnight with the
 *   panel closed; its row is kept 30 days past its expiry, and a missing row is a refusal;
 * - the account is active and still an active member of that seller;
 * - the seller is approved;
 * - the account's effective keys contain {@link ORDER_ALERT_KEY}, by the one key rule the gate uses.
 *
 * Nothing is cached. The answer is the allowed session ids; a failed read is `access.unavailable`,
 * never a guess, so a caller neither sends nor deletes on it. Logs counts only.
 */
export class OrderAlertSessions extends UseCase<
  { readonly sessions: readonly OrderAlertSession[] },
  ReadonlySet<Id<'Session'>>,
  OrderAlertSessionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.order-alert-sessions',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('OrderAlertSessions');

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderAlertSessionsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly sessions: readonly OrderAlertSession[] },
  ): Promise<Result<ReadonlySet<Id<'Session'>>, OrderAlertSessionsFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    if (input.sessions.length > MAX_ORDER_ALERT_SESSIONS) {
      throw new RangeError('orderAlertSessions: too many sessions in one call');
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
        msg: 'identity.order-alert-sessions.unavailable',
        count: input.sessions.length,
        marketId: market.marketId,
        correlationId: context.correlationId,
        err: error,
      });
      return err({ code: 'access.unavailable' });
    }
  }

  private async allowed(
    market: MarketContext,
    asked: readonly OrderAlertSession[],
  ): Promise<ReadonlySet<Id<'Session'>>> {
    const sellerIds = [...new Set(asked.map((one) => one.sellerId))];
    const approved = new Set(
      (await this.deps.sellerAccess.findRegistered(market, sellerIds))
        .filter((seller) => seller.state.state === 'approved')
        .map((seller) => seller.state.sellerId),
    );
    // Who may see orders, and of which seller: one answer per account.
    const accountIds = [...new Set(asked.map((one) => one.accountId))];
    const grants = await this.deps.grants.grantsOf(market, accountIds);
    const sellerOf = new Map<Id<'Account'>, Id<'Seller'>>();
    for (const accountId of accountIds) {
      const account = await this.deps.accounts.findById(market, accountId);
      if (account?.state.population !== 'seller' || account.state.status !== 'active') continue;
      const membership = await this.deps.memberships.findActiveByAccount(market, accountId);
      if (membership === null || !approved.has(membership.state.sellerId)) continue;
      const { sellerId } = membership.state;
      const keys = this.deps.effectiveKeys({
        population: 'seller',
        accountId,
        sellerId,
        grant: grants.get(accountId) ?? null,
      });
      if (holdsEvery(keys, [ORDER_ALERT_KEY])) sellerOf.set(accountId, sellerId);
    }
    const allowed = new Set<Id<'Session'>>();
    for (const one of asked) {
      if (sellerOf.get(one.accountId) !== one.sellerId) continue;
      const session = await this.deps.sessions.findById(market, one.sessionId);
      if (
        session !== null &&
        session.accountId === one.accountId &&
        session.population === 'seller' &&
        session.sellerId === one.sellerId &&
        session.revokedAt === null &&
        !hasActingAsMarker(session)
      ) {
        allowed.add(session.id);
      }
    }
    return allowed;
  }
}
