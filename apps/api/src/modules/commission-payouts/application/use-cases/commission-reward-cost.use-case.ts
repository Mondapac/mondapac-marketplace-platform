import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  isPlatformAdminActor,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import {
  MAX_REWARD_COST_WINDOW_DAYS,
  type CommissionPayoutsReportingFacade,
  type CommissionRewardCost,
  type LedgerReportFailure,
} from '../../contracts/commission-payouts-reporting.facade';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../contracts/permissions';
import type { LedgerReportDependencies } from '../ledger-report-flow';
import type { CommissionRewardTax } from '../ports/commission-policy';

type Request = Parameters<CommissionPayoutsReportingFacade['commissionRewardCost']>[1];

const DAY_MS = 86_400_000;

/**
 * `commission-payouts.commission-reward-cost` (marketing plan PR 3.6): the commission that rewards
 * took off the orders paid in a window, for the Marketing cost card. Key
 * `commission-payouts.settlement.view`, a platform admin acting as themselves. Past cost is answered
 * also while the Market lets no reward be given.
 */
export class CommissionRewardCostQuery extends UseCase<
  Request,
  CommissionRewardCost,
  LedgerReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.commission-reward-cost',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LedgerReportDependencies & { readonly policy: CommissionRewardTax },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { window, currency }: Request,
  ): Promise<Result<CommissionRewardCost, LedgerReportFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const length = window.to.epochMilliseconds - window.from.epochMilliseconds;
    if (
      length <= 0 ||
      length > MAX_REWARD_COST_WINDOW_DAYS * DAY_MS ||
      !/^[A-Z]{3}$/.test(currency)
    ) {
      return err({ code: 'validation.failed' });
    }
    const allowed = await this.deps.policy.rewardsOpen(context).catch(() => false);
    return this.deps.unitOfWork.run<CommissionRewardCost, LedgerReportFailure>(
      context.market,
      async () =>
        ok({ allowed, ...(await this.deps.reader.rewardCost(context.market, window, currency)) }),
      { readOnly: true },
    );
  }
}
