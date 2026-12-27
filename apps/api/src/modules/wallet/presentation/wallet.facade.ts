import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { AdminBalanceOf } from '../application/use-cases/admin-balance-of.use-case';
import type { AdminCustomerCreditsOf } from '../application/use-cases/admin-customer-credits-of.use-case';
import type { AdminCustomersWithCreditOf } from '../application/use-cases/admin-customers-with-credit-of.use-case';
import type { BalanceOf } from '../application/use-cases/balance-of.use-case';
import type { ClawBackCredit } from '../application/use-cases/claw-back-credit.use-case';
import type { CaptureHold } from '../application/use-cases/capture-hold.use-case';
import type { GrantCredit } from '../application/use-cases/grant-credit.use-case';
import type { HoldOwnCredit } from '../application/use-cases/hold-own-credit.use-case';
import type { OwnBalanceOf } from '../application/use-cases/own-balance-of.use-case';
import type { OwnCreditMovements } from '../application/use-cases/own-credit-movements.use-case';
import type { OwnPromoCreditSpent } from '../application/use-cases/own-promo-credit-spent.use-case';
import type { OwnSpendConfirmLimit } from '../application/use-cases/own-spend-confirm-limit.use-case';
import type { OwnSpendableCredit } from '../application/use-cases/own-spendable-credit.use-case';
import type { PlaceHold } from '../application/use-cases/place-hold.use-case';
import type { ReleaseHold } from '../application/use-cases/release-hold.use-case';
import type { ReleaseOwnCredit } from '../application/use-cases/release-own-credit.use-case';
import type { ReturnCredit } from '../application/use-cases/return-credit.use-case';
import type {
  ClawBackCreditRequest,
  CreditMovementsPage,
  GrantCreditRequest,
  HoldOwnCreditRequest,
  PlaceHoldRequest,
  ReturnCreditRequest,
  SettleHoldRequest,
  SettleOwnHoldRequest,
  WalletFacade,
} from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class WalletFacadeImplementation implements WalletFacade {
  constructor(
    private readonly grant: GrantCredit,
    private readonly place: PlaceHold,
    private readonly capture: CaptureHold,
    private readonly release: ReleaseHold,
    private readonly balance: BalanceOf,
    private readonly ownBalance: OwnBalanceOf,
    private readonly adminBalance: AdminBalanceOf,
    private readonly clawBack: ClawBackCredit,
    private readonly customerCredits: AdminCustomerCreditsOf,
    private readonly withCredit: AdminCustomersWithCreditOf,
    private readonly giveBack: ReturnCredit,
    private readonly holdOwn: HoldOwnCredit,
    private readonly releaseOwn: ReleaseOwnCredit,
    private readonly ownSpendable: OwnSpendableCredit,
    private readonly movements: OwnCreditMovements,
    private readonly promoSpent: OwnPromoCreditSpent,
    private readonly confirmLimit: OwnSpendConfirmLimit,
  ) {}

  clawBackCredit(context: CallContext, request: ClawBackCreditRequest) {
    return this.clawBack.execute(context, request);
  }

  grantCredit(context: CallContext, request: GrantCreditRequest) {
    return this.grant.execute(context, request);
  }

  placeHold(context: CallContext, request: PlaceHoldRequest) {
    return this.place.execute(context, request);
  }

  holdOwnCredit(context: CallContext, request: HoldOwnCreditRequest) {
    return this.holdOwn.execute(context, request);
  }

  releaseOwnCredit(context: CallContext, request: SettleOwnHoldRequest) {
    return this.releaseOwn.execute(context, request);
  }

  ownSpendableCredit(context: CallContext) {
    return this.ownSpendable.execute(context, {});
  }

  ownSpendConfirmLimit(context: CallContext) {
    return this.confirmLimit.execute(context, {});
  }

  ownCreditMovements(context: CallContext, page: CreditMovementsPage) {
    return this.movements.execute(context, page);
  }

  ownPromoCreditSpent(
    context: CallContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ) {
    return this.promoSpent.execute(context, window);
  }

  captureHold(context: CallContext, request: SettleHoldRequest) {
    return this.capture.execute(context, request);
  }

  releaseHold(context: CallContext, request: SettleHoldRequest) {
    return this.release.execute(context, request);
  }

  returnCredit(context: CallContext, request: ReturnCreditRequest) {
    return this.giveBack.execute(context, request);
  }

  balanceOf(context: CallContext, customerAccountId: Id<'Account'>) {
    return this.balance.execute(context, { customerAccountId });
  }

  adminBalanceOf(context: CallContext, customerAccountId: Id<'Account'>) {
    return this.adminBalance.execute(context, { customerAccountId });
  }

  ownBalanceOf(context: CallContext) {
    return this.ownBalance.execute(context, {});
  }

  adminCustomerCredits(context: CallContext, customerAccountIds: readonly Id<'Account'>[]) {
    return this.customerCredits.execute(context, { customerAccountIds });
  }

  adminCustomersWithCredit(context: CallContext, limit: number) {
    return this.withCredit.execute(context, { limit });
  }
}
