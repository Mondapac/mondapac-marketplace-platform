import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  CREDIT_SPEND_ACTION,
  creditSpendVerdict,
  type CreditSpendVerdict,
} from '../../domain/credit-confirmation';
import type { CreditConfirmationRepository } from '../ports/credit-confirmation.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { StepUpRepository } from '../ports/step-up.repository';
import { isActingAsSession } from '../sellers/access-decision-reads';

export interface CheckCreditSpendInput {
  /** Whether the credit is above the Market's limit; the caller holds the limit and the sum. */
  readonly aboveLimit: boolean;
}

export type CheckCreditSpendFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface CheckCreditSpendDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly creditConfirmations: CreditConfirmationRepository;
  readonly stepUp: StepUpRepository;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
}

/**
 * Whether the signed-in buyer may spend store credit now (marketing 3.1e; the use case behind
 * `IdentityFacade.creditSpendCheck`). Rule `own-resources`, customers only, never an acting-as
 * session. `locked` for a while after the buyer's sign-in details changed; otherwise this session
 * needs a confirmation, recent when `aboveLimit`. Read-only: a confirmation is not used up, so a
 * declined card never asks for a new code. A Market without the policy, or a failed read, is
 * `access.unavailable`: the caller refuses the credit, never allows it.
 */
export class CheckCreditSpend extends UseCase<
  CheckCreditSpendInput,
  CreditSpendVerdict,
  CheckCreditSpendFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.check-credit-spend',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('CheckCreditSpend');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CheckCreditSpendDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CheckCreditSpendInput,
  ): Promise<Result<CreditSpendVerdict, CheckCreditSpendFailure>> {
    const { market, actor } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'customer' ||
      isActingAsSession(actor)
    ) {
      return err({ code: 'access.denied' });
    }
    const policy = this.deps.policy.creditConfirmationPolicy(market);
    if (policy === null) return err({ code: 'access.unavailable' });
    const { accountId, sessionId } = actor;
    const { creditConfirmations, stepUp, clock } = this.deps;
    try {
      return await this.deps.unitOfWork.run<CreditSpendVerdict, CheckCreditSpendFailure>(
        market,
        async () => {
          const state = await creditConfirmations.signInStateOf(market, accountId);
          if (state === null || !state.active) return err({ code: 'access.denied' });
          return ok(
            creditSpendVerdict({
              signInChangedAt: state.signInChangedAt,
              confirmedAt: await stepUp.proofOf(market, sessionId, CREDIT_SPEND_ACTION),
              aboveLimit: input.aboveLimit,
              policy,
              now: clock.now(),
            }),
          );
        },
        { readOnly: true },
      );
    } catch {
      this.#logger.warn({
        msg: 'identity.check-credit-spend.unit-unavailable',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }
}
