import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { PAYMENTS_CONNECTED_ACCOUNT_VIEW } from '../../contracts/permissions';
import type { PaymentsDependencies } from '../payments-dependencies';

export interface LastPayoutAccountChangeInput {
  readonly sellerId: Id<'Seller'>;
}

export type LastPayoutAccountChangeFailure =
  AccessDenied | { readonly code: 'validation.failed' } | { readonly code: 'payments.unavailable' };

/** `initial` is only ever a shop's first change, so the newest two always tell. */
const NEWEST = 2;

/**
 * `payments.last-payout-account-change`: when a seller last changed the payout account, for the
 * admin who approves a payout (accounting 0.4). Rule `permissions [payments.connected-account.view]`.
 */
export class LastPayoutAccountChange extends UseCase<
  LastPayoutAccountChangeInput,
  Temporal.Instant | null,
  LastPayoutAccountChangeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.last-payout-account-change',
    rule: { kind: 'permissions', allOf: [PAYMENTS_CONNECTED_ACCOUNT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<PaymentsDependencies, 'unitOfWork' | 'accounts'>,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { sellerId }: LastPayoutAccountChangeInput,
  ): Promise<Result<Temporal.Instant | null, LastPayoutAccountChangeFailure>> {
    if (typeof sellerId !== 'string' || !parseId(sellerId).ok) {
      return err({ code: 'validation.failed' });
    }
    const { market } = context;
    return this.deps.unitOfWork.run<Temporal.Instant | null, LastPayoutAccountChangeFailure>(
      market,
      async () => {
        const changes = await this.deps.accounts.changesOf(market, sellerId, NEWEST);
        return ok(changes.find((change) => change.kind !== 'initial')?.detectedAt ?? null);
      },
      { readOnly: true },
    );
  }
}
