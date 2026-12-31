import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { sessionIsLive } from '../../domain/session';
import type { EffectiveKeyResolver } from '../access/effective-keys';
import { actingSessionHolds } from '../acting/acting-session-holds';
import type { AccountRepository } from '../ports/account.repository';
import type { ActingSessionRepository } from '../ports/acting-session.repository';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import type { SellerAccessRepository } from '../ports/seller-access.repository';
import type { SessionTokens } from '../ports/session-secrets';
import type { SessionRepository } from '../ports/session.repository';

export interface EnterSellerPanelInput {
  /** The hand-over token of the link: a SECRET, never logged or echoed. */
  readonly handover: unknown;
  /** The seller session cookie this browser already holds, or null. */
  readonly currentToken: string | null;
}

export interface EnterSellerPanelOutput {
  readonly code: 'seller-panel.entered';
  /** The session token, for the cookie only. */
  readonly token: string;
}

export type EnterSellerPanelFailure =
  /** One answer for every cause: unknown, used, too old, or something it stood on ended. */
  | { readonly code: 'handover.invalid' }
  /** This browser is signed in as a real seller; the link stays usable. */
  | { readonly code: 'seller-session.open' };

export interface EnterSellerPanelDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly grants: RoleGrantReader;
  readonly effectiveKeys: EffectiveKeyResolver;
  readonly sellerAccess: SellerAccessRepository;
  readonly sessions: SessionRepository;
  readonly acting: ActingSessionRepository;
  readonly tokens: SessionTokens;
  readonly handoverTokens: SessionTokens;
  readonly clock: Clock;
}

/**
 * "Login as Seller" (SEL-08, ADR-0088), the second half: the seller panel swaps the hand-over token
 * for the acting session of its own origin. Rule `anonymous`: the token is the credential, 256 bits,
 * for 60 seconds and one use. The unit takes the same locks as `OpenSellerPanel` and asks again
 * everything the opening stands on, then one conditional update spends the token. The opening is
 * already in the audit log.
 */
export class EnterSellerPanel extends UseCase<
  EnterSellerPanelInput,
  EnterSellerPanelOutput,
  EnterSellerPanelFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.enter-seller-panel',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('EnterSellerPanel');

  constructor(
    gate: UseCaseGate,
    private readonly deps: EnterSellerPanelDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: EnterSellerPanelInput,
  ): Promise<Result<EnterSellerPanelOutput, EnterSellerPanelFailure>> {
    const result = await this.enter(context, input);
    this.#logger.log({
      msg: 'identity.enter-seller-panel',
      outcome: result.ok ? result.value.code : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async enter(
    context: CallContext,
    input: EnterSellerPanelInput,
  ): Promise<Result<EnterSellerPanelOutput, EnterSellerPanelFailure>> {
    const { market } = context;
    const { acting, sessions, tokens, handoverTokens, accounts, clock } = this.deps;
    const handoverHash =
      typeof input.handover === 'string' ? handoverTokens.hashOf(input.handover) : null;
    if (handoverHash === null) return err({ code: 'handover.invalid' });
    const currentHash = input.currentToken === null ? null : tokens.hashOf(input.currentToken);

    const before = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok({
          opening: await acting.findByHandover(market, handoverHash),
          current:
            currentHash === null ? null : await sessions.findForAuthentication(market, currentHash),
        }),
      { readOnly: true },
    );
    if (!before.ok || before.value.opening === null) return err({ code: 'handover.invalid' });
    // Never over a real seller's session: whoever uses this browser signs out first.
    const { opening, current } = before.value;
    if (current !== null && sessionIsLive(current.session, clock.now())) {
      return err({ code: 'seller-session.open' });
    }

    const { adminAccountId, ownerAccountId, sellerId } = opening.session;
    const issued = tokens.issue();
    const entered = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<void, EnterSellerPanelFailure>> => {
        for (const accountId of [adminAccountId, ownerAccountId].sort()) {
          if (!(await accounts.lockCredential(market, accountId))) {
            return err({ code: 'handover.invalid' });
          }
        }
        if (!(await this.deps.sellerAccess.lockForSession(market, sellerId))) {
          return err({ code: 'handover.invalid' });
        }
        const now = clock.now();
        const found = await acting.findByHandover(market, handoverHash);
        if (found === null || !(await actingSessionHolds(this.deps, market, found, now))) {
          return err({ code: 'handover.invalid' });
        }
        return (await acting.redeem(market, handoverHash, issued.tokenHash, now))
          ? ok(undefined)
          : err({ code: 'handover.invalid' });
      },
    );
    if (!entered.ok) return entered;
    return ok({ code: 'seller-panel.entered', token: issued.token });
  }
}
