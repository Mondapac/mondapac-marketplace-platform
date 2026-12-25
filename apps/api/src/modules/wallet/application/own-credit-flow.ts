import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Money, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  CreditMovement,
  CreditMovementsPage,
  WalletFailure,
} from '../contracts/wallet.facade';
import { refusalFor } from '../domain/wallet-status';
import { spendingCustomer } from './customer-spender';
import type { MarketSettingRepository } from './ports/market-setting.repository';
import type { OwnCreditReader } from './ports/own-credit.reader';
import type { WalletPolicy } from './ports/wallet-policy';

// What the buyer's Rewards page is told about their own store credit (marketing plan PR 3.9): the
// list of what came and went, and the promo credit their orders really took. Reads work in every
// state of the wallet but off.

export const MAX_MOVEMENTS = 100;

export interface OwnCreditDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly settings: MarketSettingRepository;
  readonly policy: WalletPolicy;
  readonly credit: OwnCreditReader;
}

const invalid = (path: string) =>
  err({ code: 'validation.failed', fields: [{ path, code: 'range' }] } as const);

/** Runs `read` for the calling customer in a read-only unit, in the Market's currency. */
async function forOwner<T>(
  deps: OwnCreditDependencies,
  context: CallContext,
  read: (
    accountId: NonNullable<ReturnType<typeof spendingCustomer>>,
    currency: string,
  ) => Promise<T>,
): Promise<Result<T, WalletFailure>> {
  const accountId = spendingCustomer(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const policy = deps.policy.settings(context.market);
  if (policy === null) return err({ code: 'wallet.unavailable' });
  return deps.unitOfWork.run<T, WalletFailure>(
    context.market,
    async () => {
      const setting = await deps.settings.find(context.market);
      if (refusalFor(setting?.status ?? 'off', 'read') !== null) {
        return err({ code: 'wallet.disabled' } as const);
      }
      return ok(await read(accountId, policy.currency));
    },
    { readOnly: true },
  );
}

export async function ownCreditMovements(
  deps: OwnCreditDependencies,
  context: CallContext,
  page: CreditMovementsPage,
): Promise<Result<readonly CreditMovement[], WalletFailure>> {
  if (!Number.isInteger(page.limit) || page.limit < 1 || page.limit > MAX_MOVEMENTS) {
    return invalid('limit');
  }
  return forOwner(deps, context, (accountId) =>
    deps.credit.movements(context.market, accountId, page),
  );
}

export async function ownPromoCreditSpent(
  deps: OwnCreditDependencies,
  context: CallContext,
  window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
): Promise<Result<Money, WalletFailure>> {
  if (Temporal.Instant.compare(window.from, window.to) >= 0) return invalid('to');
  return forOwner(deps, context, async (accountId, currency) =>
    money(await deps.credit.promoSpent(context.market, accountId, window), currency),
  );
}
