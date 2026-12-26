import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  isPlatformAdminActor,
  type AccessDeclaration,
  type PermissionKey,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_POINTS_CREDIT_WINDOW_DAYS,
  type AdminCreditReportFailure,
  type PointsCreditCost,
  type WalletReportingFacade,
} from '../../contracts/wallet-reporting.facade';
import type { PointsCreditReader } from '../ports/admin-credit-report.reader';

type Request = Parameters<WalletReportingFacade['pointsCreditCost']>[1];

const DAY_MS = 86_400_000;

/**
 * The keys of the Marketing cost card, of commission-payouts and promotions. Both depend on this
 * module, so the literals are cast here; a contract test pins them to the declarations.
 */
const COST_CARD_KEYS = [
  'commission-payouts.settlement.view' as PermissionKey,
  'promotions.promotion.manage' as PermissionKey,
] as const;

/**
 * `wallet.points-credit-cost` (marketing plan PR 6.3): the store credits given for points in a window,
 * for the Marketing cost card. A platform admin acting as themselves. Answered whatever the state of
 * the wallet: money already given stays given.
 */
export class PointsCreditCostQuery extends UseCase<
  Request,
  PointsCreditCost,
  AdminCreditReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.points-credit-cost',
    rule: { kind: 'permissions', allOf: [...COST_CARD_KEYS] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: {
      readonly unitOfWork: UnitOfWork;
      readonly credits: PointsCreditReader;
    },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { window, currency }: Request,
  ): Promise<Result<PointsCreditCost, AdminCreditReportFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const length = window.to.epochMilliseconds - window.from.epochMilliseconds;
    if (
      !(length > 0) ||
      length > MAX_POINTS_CREDIT_WINDOW_DAYS * DAY_MS ||
      !/^[A-Z]{3}$/.test(currency)
    ) {
      return err({ code: 'validation.failed' });
    }
    return this.deps.unitOfWork.run<PointsCreditCost, AdminCreditReportFailure>(
      context.market,
      async () => ok(await this.deps.credits.given(context.market, window, currency)),
      { readOnly: true },
    );
  }
}
