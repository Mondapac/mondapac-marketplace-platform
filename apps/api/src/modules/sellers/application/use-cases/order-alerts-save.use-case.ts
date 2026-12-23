import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_STORE_SETTINGS_EDIT } from '../../contracts/permissions';
import { OrderAlertsChanged } from '../../domain/audit';
import {
  NO_SHOP_CHOICE,
  parseShopOrderAlerts,
  type ShopOrderAlerts,
} from '../../domain/order-alerts';
import { SAVE_LIMITS } from '../../domain/rate-limits';
import {
  logDraftOutcome,
  reserveRateLimits,
  sellerActorOf,
  type AccessUnavailable,
  type RateLimitDependencies,
  type RequestThrottled,
} from '../draft/draft-support';
import type { DraftConflict, DraftValidationFailed } from '../draft/draft-view';
import {
  guarded,
  orderAlertsView,
  type OrderAlertsFailure,
  type OrderAlertsReadDependencies,
  type OrderAlertsView,
} from '../store-settings/order-alerts';

export interface OrderAlertsSaveInput {
  readonly expectedVersion?: unknown;
  /** Each a value, or null to follow the platform. */
  readonly tone?: unknown;
  readonly volume?: unknown;
  readonly repeat?: unknown;
  /** On or off; left out, the saved one stays. */
  readonly phoneNotifications?: unknown;
}

export type OrderAlertsSaveFailure =
  OrderAlertsFailure | AccessUnavailable | DraftValidationFailed | RequestThrottled | DraftConflict;

export interface OrderAlertsSaveDependencies
  extends OrderAlertsReadDependencies, RateLimitDependencies {
  readonly audit: AuditWriter;
}

/**
 * `order-alerts.save` (panel sound, phase 1): the shop's own choices, for every device of the shop.
 * Rule `permissions [sellers.store-settings.edit]`, approved sellers only; the seller is
 * `ActorContext.sellerId`. A shop may not turn the repeating off where the platform keeps it on; an
 * earlier choice that the platform overrules since then may stay. A stale `expectedVersion` is
 * `conflict.stale`; a save that changes nothing writes and audits nothing.
 */
export class OrderAlertsSave extends UseCase<
  OrderAlertsSaveInput,
  OrderAlertsView,
  OrderAlertsSaveFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.order-alerts-save',
    rule: { kind: 'permissions', allOf: [SELLERS_STORE_SETTINGS_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderAlertsSaveDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OrderAlertsSaveInput,
  ): Promise<Result<OrderAlertsView, OrderAlertsSaveFailure>> {
    const result = await this.save(context, input ?? {});
    logDraftOutcome(
      'order-alerts-save',
      context,
      sellerActorOf(context)?.sellerId ?? null,
      result.ok ? 'saved' : result.error.code,
    );
    return result;
  }

  private async save(
    context: CallContext,
    input: OrderAlertsSaveInput,
  ): Promise<Result<OrderAlertsView, OrderAlertsSaveFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, orderAlerts, platformOrderAlerts, audit, clock } = this.deps;
    const reserved = await reserveRateLimits(this.deps, context, SAVE_LIMITS, owner.accountId);
    if (!reserved.ok) return reserved;

    const invalid = (path: string, code: string) =>
      err({ code: 'validation.failed' as const, fields: [{ path, code }] });
    const { expectedVersion } = input;
    if (
      typeof expectedVersion !== 'number' ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 0
    ) {
      return invalid('expectedVersion', 'format');
    }
    const sent = parseShopOrderAlerts(input);
    if (!('tone' in sent)) return err({ code: 'validation.failed', fields: sent });

    return guarded(context, 'sellers.order-alerts-save.failed', async () => {
      const platform = await platformOrderAlerts.read(context);
      return unitOfWork.run<OrderAlertsView, OrderAlertsSaveFailure>(market, async () => {
        const stored = await orderAlerts.find(market, owner.sellerId);
        if ((stored?.version ?? 0) !== expectedVersion) return err({ code: 'conflict.stale' });
        const before: ShopOrderAlerts = stored ?? NO_SHOP_CHOICE;
        const wanted: ShopOrderAlerts = {
          ...sent,
          phoneNotifications: sent.phoneNotifications ?? before.phoneNotifications,
        };
        const keptOn = platform.repeat && !platform.sellerMayTurnOff;
        if (wanted.repeat === false && before.repeat !== false && keptOn) {
          return invalid('repeat', 'not-allowed');
        }
        if (
          before.tone === wanted.tone &&
          before.volume === wanted.volume &&
          before.repeat === wanted.repeat &&
          before.phoneNotifications === wanted.phoneNotifications
        ) {
          return ok(orderAlertsView(stored, platform));
        }
        const version = await orderAlerts.save(market, owner.sellerId, {
          ...wanted,
          expectedVersion,
          by: owner.accountId,
          at: clock.now(),
        });
        if (version === null) return err({ code: 'conflict.stale' });
        await audit.record(
          context,
          OrderAlertsChanged.entry(owner.sellerId, {
            before: {
              tone: before.tone,
              volume: before.volume,
              repeat: before.repeat,
              phoneNotifications: before.phoneNotifications,
            },
            after: wanted,
          }),
        );
        return ok(orderAlertsView({ ...wanted, version }, platform));
      });
    });
  }
}
