import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { err, ok } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { sellerActorOf } from '../draft/draft-support';
import type { OrderAlertsReadDependencies } from '../store-settings/order-alerts';
import { parseSellerIds, type SellerIdsRefused } from '../summaries/read-seller-summaries';

export interface PhoneNotificationsOnInput {
  readonly sellerIds: readonly string[];
}

export type PhoneNotificationsOnFailure =
  SellerIdsRefused | { readonly code: 'access.denied' } | { readonly code: 'sellers.unavailable' };

/**
 * `phoneNotificationsOn` (Web Push, panel sound phase 2), the one query function behind both use
 * cases of the pair: which of these sellers have phone notifications on. None while the platform has
 * them off, or its settings cannot be read; otherwise every seller that did not turn them off. A
 * failed read of the shops is `sellers.unavailable`, never "on".
 */
export async function phoneNotificationsOnFor(
  deps: OrderAlertsReadDependencies,
  context: CallContext,
  sellerIds: readonly string[],
): Promise<Result<ReadonlySet<Id<'Seller'>>, PhoneNotificationsOnFailure>> {
  const ids = parseSellerIds(sellerIds);
  if (!ids.ok) return ids;
  const { market } = context;
  try {
    const platform = await deps.platformOrderAlerts.read(context);
    if (!platform.phoneNotifications || ids.value.size === 0) return ok(new Set());
    const off = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.orderAlerts.phoneNotificationsOff(market, [...ids.value])),
      { readOnly: true },
    );
    if (!off.ok) return err({ code: 'sellers.unavailable' });
    return ok(new Set([...ids.value].filter((id) => !off.value.has(id))));
  } catch {
    return err({ code: 'sellers.unavailable' });
  }
}

/**
 * `phoneNotificationsOn` for request actors: rule `own-resources`, answered to a member about their
 * own seller only. Its pair is the `system` case, which the send asks.
 */
export class PhoneNotificationsOn extends UseCase<
  PhoneNotificationsOnInput,
  ReadonlySet<Id<'Seller'>>,
  PhoneNotificationsOnFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.phone-notifications-on',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderAlertsReadDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    { sellerIds }: PhoneNotificationsOnInput,
  ): Promise<Result<ReadonlySet<Id<'Seller'>>, PhoneNotificationsOnFailure>> {
    const own = sellerActorOf(context)?.sellerId;
    if (own === undefined || sellerIds.some((id) => id !== own)) {
      return Promise.resolve(err({ code: 'access.denied' } as const));
    }
    return phoneNotificationsOnFor(this.deps, context, sellerIds);
  }
}
