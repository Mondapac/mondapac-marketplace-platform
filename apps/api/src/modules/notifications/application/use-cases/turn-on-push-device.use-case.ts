import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_SELLER_ORDER_VIEW } from '../../../ordering';
import {
  parsePushSubscription,
  PUSH_DEVICES_PER_ACCOUNT,
  type PushDevice,
  type PushFieldError,
} from '../../domain/push-device';
import { isActingAs } from '../in-app-notice-flow';
import { openPublicKey, pushDeviceEdge, type PushDeviceDependencies } from '../push-device-flow';
import { viewOfPushDevice, type PushDeviceView } from '../push-device-view';

export interface TurnOnPushDeviceInput {
  readonly endpoint: unknown;
  readonly keys: unknown;
  /** The coarse device of the request (`chrome.android`), never the raw header. */
  readonly device: string | null;
}

export type TurnOnPushDeviceFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly PushFieldError[] }
  | { readonly code: 'notifications.push-device-limit' }
  | { readonly code: 'notifications.push-unavailable' };

/**
 * Turns phone notifications on for the browser the member is using, or confirms it again (Web Push,
 * panel sound phase 2). Rule `permissions [ordering.seller-order.view]`, denied while the seller is
 * not approved and in an acting-as session: support never makes its own phone ring for a shop.
 *
 * - Refused while the platform or the shop has phone notifications off ({@link openPublicKey}).
 * - The address must be one of the known push services ({@link parsePushSubscription}).
 * - One row per browser: the same address again renews the row and ties it to the session of this
 *   request. When another member used the browser before, their row goes and this member's is new.
 * - At most {@link PUSH_DEVICES_PER_ACCOUNT} devices per member; one more is refused, none is dropped
 *   silently. The count and the write are one serializable unit, so two requests at once cannot
 *   pass the limit.
 *
 * The answer and the log never hold the address or a key.
 */
export class TurnOnPushDevice extends UseCase<
  TurnOnPushDeviceInput,
  PushDeviceView,
  TurnOnPushDeviceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.turn-on-push-device',
    rule: { kind: 'permissions', allOf: [ORDERING_SELLER_ORDER_VIEW.key] },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('TurnOnPushDevice');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PushDeviceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: TurnOnPushDeviceInput,
  ): Promise<Result<PushDeviceView, TurnOnPushDeviceFailure>> {
    const { market, actor } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'seller' ||
      actor.sellerId === null ||
      isActingAs(context)
    ) {
      return err({ code: 'access.denied' });
    }
    if ((await openPublicKey(this.deps, context, actor.sellerId)) === null) {
      return err({ code: 'notifications.push-unavailable' });
    }
    const parsed = parsePushSubscription(input);
    if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.fields });

    const { accountId, sessionId, sellerId } = actor;
    // Sealed before the unit: the key service may call out (P 3.1 row 5).
    const sealed = await this.deps.sealer.seal(market, accountId, parsed.value);
    if (!sealed.ok) return err({ code: 'access.denied' });
    const endpointHash = this.deps.sealer.hashOf(parsed.value.endpoint);
    const now = this.deps.clock.now();
    const edge = pushDeviceEdge(this.deps.clock);
    const newId = this.deps.ids.next<'PushDevice'>();

    const saved = await this.deps.unitOfWork.run<
      { readonly device: PushDevice; readonly renewed: boolean },
      TurnOnPushDeviceFailure
    >(
      market,
      async () => {
        const known = await this.deps.devices.findByEndpoint(market, endpointHash);
        const ours = {
          accountId,
          sellerId,
          sessionId,
          sealed: sealed.value,
          device: input.device,
          renewedAt: now,
        };
        if (known !== null && known.accountId === accountId) {
          const device: PushDevice = { ...known, ...ours };
          await this.deps.devices.renew(market, device);
          return ok({ device, renewed: true });
        }
        if (known !== null) await this.deps.devices.remove(market, [known]);
        const kept = await this.deps.devices.ofAccount(market, accountId, edge);
        if (kept.length >= PUSH_DEVICES_PER_ACCOUNT) {
          return err({ code: 'notifications.push-device-limit' });
        }
        const device: PushDevice = {
          ...ours,
          id: newId,
          createdAt: now,
          lastSentAt: null,
          lastEventId: null,
        };
        await this.deps.devices.add(market, device, endpointHash);
        return ok({ device, renewed: false });
      },
      { isolation: 'serializable' },
    );
    this.#logger.log({
      msg: 'notifications.push-device-turn-on',
      outcome: saved.ok ? (saved.value.renewed ? 'renewed' : 'added') : saved.error.code,
      ...(saved.ok ? { deviceId: saved.value.device.id } : {}),
      sellerId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return saved.ok ? ok(viewOfPushDevice(saved.value.device, sessionId)) : saved;
  }
}
