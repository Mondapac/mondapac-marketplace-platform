import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ADMIN_NOTICES_PER_MARKET, ADMIN_PUSH_DELIVERY_FAILING } from '../../domain/in-app-notice';
import {
  assessPushService,
  PUSH_ALERT_QUIET_HOURS,
  PUSH_HEALTH_HOURS,
} from '../../domain/push-delivery-health';
import { PUSH_SERVICES, type PushService } from '../../domain/push-device';
import type { PushDeviceDependencies } from '../push-device-flow';

export interface RaisePushDeliveryAlertOutput {
  /** The services the admins were told of by this run. */
  readonly raised: readonly PushService[];
  /** The services whose alert was closed by this run. */
  readonly cleared: readonly PushService[];
}

/**
 * Tells the admins that a push service refuses our key or does not answer, so sellers' phones stay
 * silent (Hassan's condition for turning phone notifications on). Rule `system`, run by a job for
 * each hosted Market, from the counts {@link SendOrderPush} keeps.
 *
 * One notice for each time a service starts to fail: the alert row stays open, and nothing more is
 * said, until the service takes notifications again or a day passes without any request to it. One that
 * fails again soon after opens an alert whose notice waits ({@link PUSH_ALERT_QUIET_HOURS}). The partial
 * unique index and `noticed_at` make overlapping runs raise and tell it once. The notice names the service and the
 * reason only.
 */
export class RaisePushDeliveryAlert extends UseCase<
  Record<string, never>,
  RaisePushDeliveryAlertOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.raise-push-delivery-alert',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('RaisePushDeliveryAlert');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PushDeviceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<RaisePushDeliveryAlertOutput, { readonly code: 'access.denied' }>> {
    const { delivery, notices, ids, clock, unitOfWork } = this.deps;
    const { market } = context;
    const now = clock.now();
    const written = await unitOfWork.run<RaisePushDeliveryAlertOutput, never>(market, async () => {
      const slots = await delivery.slots(market, now.subtract({ hours: PUSH_HEALTH_HOURS }));
      const raised: PushService[] = [];
      const cleared: PushService[] = [];
      for (const service of PUSH_SERVICES) {
        const health = assessPushService(slots, service, now);
        if (health.state === 'working' || health.state === 'idle') {
          if (await delivery.clear(market, service, now)) cleared.push(service);
        }
        if (health.state === 'failing') {
          const id = ids.next<'PushDeliveryAlert'>();
          await delivery.raise(market, id, service, health.reason, now);
        }
      }
      // Every open alert nobody was told of, also one no request has come to since it opened.
      const quietSince = now.subtract({ hours: PUSH_ALERT_QUIET_HOURS });
      for (const { service, reason, noticedAt } of await delivery.openAlerts(market)) {
        if (noticedAt !== null) continue;
        const last = await delivery.lastNotice(market, service, reason);
        if (last !== null && Temporal.Instant.compare(last, quietSince) > 0) continue;
        if (!(await delivery.markNoticed(market, service, now))) continue;
        raised.push(service);
        await notices.add(market, [
          {
            id: ids.next<'InAppNotice'>(),
            owner: { audience: 'admin' },
            kind: ADMIN_PUSH_DELIVERY_FAILING,
            params: { service, reason },
            createdAt: now,
          },
        ]);
      }
      if (raised.length > 0) {
        await notices.trim(
          market,
          { audience: 'admin' },
          ADMIN_NOTICES_PER_MARKET,
          ADMIN_PUSH_DELIVERY_FAILING,
        );
      }
      return ok({ raised, cleared });
    });
    if (!written.ok) return written;
    const { raised, cleared } = written.value;
    if (raised.length > 0 || cleared.length > 0) {
      this.#logger.warn({
        msg: 'notifications.push-delivery-alert',
        raised,
        cleared,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return written;
  }
}
