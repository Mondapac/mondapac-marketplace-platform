import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  addPushCounts,
  NO_PUSH_COUNTS,
  pushCountSlot,
  type PushCounts,
} from '../../domain/push-delivery-health';
import {
  PUSH_LATE_MINUTES,
  pushServiceOf,
  type PushDevice,
  type PushKind,
  type PushOutcome,
  type PushService,
} from '../../domain/push-device';
import {
  MAX_DEVICES_PER_READ,
  pushDeviceEdge,
  splitByAccess,
  type PushDeviceDependencies,
} from '../push-device-flow';

/** Which event is announced: a paid order (to each of its sellers), or one seller's near deadline. */
export type OrderPushAlert =
  | { readonly kind: 'new-order'; readonly orderId: string }
  | { readonly kind: 'answer-soon'; readonly sellerId: Id<'Seller'> };

export interface SendOrderPushInput {
  readonly delivery: EventDelivery;
  readonly occurredAt: Temporal.Instant;
  readonly alert: OrderPushAlert;
}

export interface SendOrderPushOutput {
  /** `done`, or why nothing was sent. */
  readonly result: 'done' | 'off' | 'late' | 'nothing-waiting' | 'no-device';
  readonly sent: number;
  readonly removed: number;
}

export type SendOrderPushFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  /** Some devices were not reached: the event comes due again and only those are tried. */
  | { readonly code: 'notifications.push-incomplete' };

/** Requests to the push services at one time. */
export const PUSH_CONCURRENCY = 25;

/**
 * No request starts later than this after the use case began. With the transport's own timeout (4 s)
 * and the closing unit it keeps the handler inside the dispatcher's budget (20 s); the devices left
 * over are reached by the next attempt.
 */
export const PUSH_SENDING_MS = 6_000;

/**
 * Tells the sellers' phones that an order arrived, or that one is still unanswered close to its
 * deadline (Web Push, panel sound phase 2). Rule `system`: run for `ordering.order-paid.v1` and
 * `ordering.seller-order-acceptance-due-soon.v1`, by subscriptions of its own, so a push service
 * that is down never delays the notice in the panel or the mail.
 *
 * - The notification holds a kind and the number of orders waiting, nothing else (Hassan).
 * - Nothing is sent while the platform has phone notifications off, nor to a shop that turned them
 *   off; its devices stay for when it turns them on again.
 * - Right before sending, identity is asked again about every device: a member who signed out, left
 *   the team or lost `ordering.seller-order.view` gets nothing and the device is deleted.
 * - Nothing is sent once no order waits any more, unless the order was accepted at payment, nor for
 *   an event older than {@link PUSH_LATE_MINUTES} minutes.
 * - The requests go out before the closing unit. A device the push service took it for keeps the
 *   event's id, so a retry skips it; two events at the same moment may at worst repeat one
 *   notification, which replaces the first on the phone. One the service calls gone is deleted.
 * - What became of the requests is counted by push service, for the admins' alert
 *   (`RaisePushDeliveryAlert`). A count that cannot be written is only logged: it never makes a
 *   phone ring twice.
 *
 * Logs ids, codes and counts only: never a push address, a key or the notification.
 */
export class SendOrderPush extends UseCase<
  SendOrderPushInput,
  SendOrderPushOutput,
  SendOrderPushFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-order-push',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendOrderPush');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PushDeviceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendOrderPushInput,
  ): Promise<Result<SendOrderPushOutput, SendOrderPushFailure>> {
    const { market } = context;
    const { delivery, alert } = input;
    const startedAt = this.deps.clock.now();
    if (this.deps.transport.publicKey === null) return this.close(context, input, 'off');
    const late = input.occurredAt.add({ minutes: PUSH_LATE_MINUTES });
    if (Temporal.Instant.compare(startedAt, late) > 0) return this.close(context, input, 'late');

    const all = await this.waitingOf(context, alert);
    if (all.size === 0) return this.close(context, input, 'nothing-waiting');
    // The platform's switch, then each shop's own, asked at every send.
    const on = await this.deps.sellers.phoneNotificationsOn(context, [...all.keys()]);
    if (!on.ok) {
      throw new Error(`send-order-push: the switches could not be read: ${on.error.code}`);
    }
    const waiting = new Map([...all].filter(([sellerId]) => on.value.has(sellerId)));
    if (waiting.size === 0) return this.close(context, input, 'off');

    const edge = pushDeviceEdge(this.deps.clock);
    const read = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok(
          await this.deps.devices.ofSellers(
            market,
            [...waiting.keys()],
            edge,
            MAX_DEVICES_PER_READ,
          ),
        ),
      { readOnly: true },
    );
    if (!read.ok) return read;
    if (read.value.length === MAX_DEVICES_PER_READ) {
      this.#logger.warn({
        msg: 'notifications.push-devices-capped',
        ...this.fields(context, input),
      });
    }
    const due = read.value.filter((device) => device.lastEventId !== delivery.eventId);
    if (due.length === 0) return this.close(context, input, 'no-device');
    const split = await splitByAccess(this.deps, context, due);
    if (split === null) return err({ code: 'access.unavailable' });

    const { outcomes, counts } = await this.sendAll(
      context,
      alert.kind,
      split.allowed,
      waiting,
      startedAt,
    );
    const withOutcome = (...wanted: readonly PushOutcome[]) =>
      split.allowed.filter((device) => wanted.includes(outcomes.get(device.id) ?? 'failed'));
    const sent = withOutcome('sent').map((device) => device.id);
    const gone = [...split.refused, ...withOutcome('gone')];
    const refused = withOutcome('refused').length;
    const failed = withOutcome('failed').length;
    if (refused > 0) {
      // 401 and 403 mean our VAPID key or token is not accepted: an operator has to look.
      this.#logger.error({
        msg: 'notifications.push-refused',
        refused,
        ...this.fields(context, input),
      });
    }
    const record = async () => {
      const removed = await this.deps.devices.remove(market, gone);
      if (sent.length > 0) {
        await this.deps.devices.markSent(market, sent, delivery.eventId, this.deps.clock.now());
      }
      return ok(removed);
    };
    if (failed > 0) {
      // What did go out is kept, and the event stays due for the rest.
      const kept = await this.deps.unitOfWork.run(market, record);
      await this.count(context, input, counts);
      if (!kept.ok) return kept;
      this.#logger.warn({
        msg: 'notifications.push-incomplete',
        sent: sent.length,
        failed,
        removed: kept.value,
        ...this.fields(context, input),
      });
      return err({ code: 'notifications.push-incomplete' });
    }
    const closed = await this.close(context, input, 'done', sent.length, record);
    await this.count(context, input, counts);
    return closed;
  }

  /**
   * The sellers to tell, with how many orders wait for each. A seller for whom none waits is left
   * out, unless this very order was accepted at payment (nobody has to answer, but it is new).
   */
  private async waitingOf(
    context: CallContext,
    alert: OrderPushAlert,
  ): Promise<ReadonlyMap<Id<'Seller'>, number>> {
    const accepted = new Set<Id<'Seller'>>();
    let sellerIds: readonly Id<'Seller'>[];
    if (alert.kind === 'answer-soon') {
      sellerIds = [alert.sellerId];
    } else {
      const notice = await this.deps.ordering.orderNotice(context, alert.orderId);
      if (!notice.ok) {
        // No longer a confirmed order: there is nothing to announce.
        if (notice.error.code === 'ordering.order-not-found') return new Map();
        throw new Error(`send-order-push: the order could not be read: ${notice.error.code}`);
      }
      sellerIds = notice.value.sellerOrders.map((order) => order.sellerId);
      for (const order of notice.value.sellerOrders) {
        if (order.acceptedAtPayment) accepted.add(order.sellerId);
      }
    }
    const counts = await this.deps.ordering.waitingOrderCounts(context, sellerIds);
    if (!counts.ok) {
      throw new Error(`send-order-push: the counts could not be read: ${counts.error.code}`);
    }
    return new Map(
      [...counts.value].filter(([sellerId, count]) => count > 0 || accepted.has(sellerId)),
    );
  }

  /** Adds the requests of this attempt to the counts, in a unit of its own; never throws. */
  private async count(
    context: CallContext,
    input: SendOrderPushInput,
    counts: ReadonlyMap<PushService, PushCounts>,
  ): Promise<void> {
    if (counts.size === 0) return;
    const { clock, delivery, unitOfWork } = this.deps;
    try {
      await unitOfWork.run(context.market, async () =>
        ok(await delivery.add(context.market, pushCountSlot(clock.now()), counts)),
      );
    } catch (error) {
      this.#logger.error({
        msg: 'notifications.push-not-counted',
        ...this.fields(context, input),
        err: error,
      });
    }
  }

  /**
   * Sends to every device, a bounded number at a time, and counts the requests by push service; a
   * device not reached in time has no outcome and is not counted.
   */
  private async sendAll(
    context: CallContext,
    kind: PushKind,
    devices: readonly PushDevice[],
    waiting: ReadonlyMap<Id<'Seller'>, number>,
    startedAt: Temporal.Instant,
  ): Promise<{
    readonly outcomes: ReadonlyMap<Id<'PushDevice'>, PushOutcome>;
    readonly counts: ReadonlyMap<PushService, PushCounts>;
  }> {
    const outcomes = new Map<Id<'PushDevice'>, PushOutcome>();
    const counts = new Map<PushService, PushCounts>();
    const stopAt = startedAt.epochMilliseconds + PUSH_SENDING_MS;
    const queue = [...devices];
    const worker = async () => {
      for (;;) {
        if (this.deps.clock.now().epochMilliseconds >= stopAt) return;
        const device = queue.shift();
        if (device === undefined) return;
        const { outcome, service } = await this.sendOne(context, kind, device, waiting);
        outcomes.set(device.id, outcome);
        if (service !== null) {
          const before = counts.get(service) ?? NO_PUSH_COUNTS;
          counts.set(service, addPushCounts(before, { ...NO_PUSH_COUNTS, [outcome]: 1 }));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PUSH_CONCURRENCY, queue.length) }, worker));
    return { outcomes, counts };
  }

  /** One notification; `service` is null when no push service was asked. */
  private async sendOne(
    context: CallContext,
    kind: PushKind,
    device: PushDevice,
    waiting: ReadonlyMap<Id<'Seller'>, number>,
  ): Promise<{ readonly outcome: PushOutcome; readonly service: PushService | null }> {
    try {
      const { market } = context;
      const subscription = await this.deps.sealer.open(market, device.accountId, device.sealed);
      if (subscription === null) return { outcome: 'gone', service: null };
      const count = waiting.get(device.sellerId) ?? 0;
      const outcome = await this.deps.transport.send(subscription, { v: 1, kind, waiting: count });
      return { outcome, service: pushServiceOf(subscription.endpoint) };
    } catch (error) {
      // One device's fault (a key that cannot be read now) never stops the others.
      this.#logger.error({
        msg: 'notifications.push-device-failed',
        deviceId: device.id,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        err: error,
      });
      return { outcome: 'failed', service: null };
    }
  }

  /** The event is finished with: the inbox row and, when given, what the send changed, in one unit. */
  private async close(
    context: CallContext,
    input: SendOrderPushInput,
    result: SendOrderPushOutput['result'],
    sent = 0,
    record: () => Promise<Result<number, never>> = () => Promise.resolve(ok(0)),
  ): Promise<Result<SendOrderPushOutput, SendOrderPushFailure>> {
    const closed = await this.deps.unitOfWork.runOnce(context.market, input.delivery, record);
    if (!closed.ok) return closed;
    const output = { result, sent, removed: closed.value.handled ? closed.value.value : 0 };
    this.#logger.log({
      msg: 'notifications.push-closed',
      ...output,
      ...this.fields(context, input),
    });
    return ok(output);
  }

  private fields(context: CallContext, input: SendOrderPushInput) {
    return {
      kind: input.alert.kind,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    };
  }
}
