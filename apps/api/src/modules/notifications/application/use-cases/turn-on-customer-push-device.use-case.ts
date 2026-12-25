import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PUSH_CHOICE } from '../../../legal';
import {
  CUSTOMER_PUSH_DEVICES_PER_ACCOUNT,
  type CustomerPushDevice,
} from '../../domain/customer-push';
import {
  checkBrowser,
  customerPushEdge,
  viewOfCustomerDevice,
  type CustomerPushBrowser,
  type CustomerPushDependencies,
  type CustomerPushDeviceView,
  type CustomerPushRefusal,
} from '../customer-push-flow';

export interface TurnOnCustomerPushDeviceInput extends CustomerPushBrowser {
  /** The version of the words shown beside the switch. */
  readonly wording: unknown;
}

export type TurnOnCustomerPushDeviceFailure =
  | CustomerPushRefusal
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly code: 'notifications.push-device-limit' }
  /** The device was turned off again meanwhile: nothing is on, and the customer may try again. */
  | { readonly code: 'notifications.conflict' };

/**
 * The customer turned the switch on: keeps this browser and records the consent (marketing plan
 * PR 5.5). Only ever the answer to a click, with the version of the words that were shown; a page
 * that merely opens uses {@link ConfirmCustomerPushDevice}, which gives no consent.
 *
 * - One row per browser. The same address again renews the row; when another customer used the
 *   browser before, their row goes and this customer's is new.
 * - At most {@link CUSTOMER_PUSH_DEVICES_PER_ACCOUNT} devices. The count and the write are one
 *   serializable unit, so two requests at once cannot pass the limit.
 * - The device is kept first and the consent is recorded after it, in legal's own unit. When legal
 *   refuses, a device added here goes again; should that fail too, the device is silent all the
 *   same, because every send asks for the consent.
 * - The device is then looked up once more: when it was turned off between the two steps, the
 *   consent goes with it, so an "off" is never overtaken by the "on" before it.
 *
 * The answer and the log never hold the address or a key.
 */
export class TurnOnCustomerPushDevice extends UseCase<
  TurnOnCustomerPushDeviceInput,
  CustomerPushDeviceView,
  TurnOnCustomerPushDeviceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.turn-on-customer-push-device',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('TurnOnCustomerPushDevice');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerPushDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: TurnOnCustomerPushDeviceInput,
  ): Promise<Result<CustomerPushDeviceView, TurnOnCustomerPushDeviceFailure>> {
    const { market } = context;
    const { customerDevices } = this.deps;
    const checked = await checkBrowser(this.deps, context, input);
    if (!checked.ok) return checked;
    // Before anything is written: a page with older words changes nothing. Legal checks it again.
    if (input.wording !== PUSH_CHOICE.wording) {
      return err({ code: 'validation.failed', fields: [{ path: 'wording', code: 'one-of' }] });
    }
    const { accountId, sessionId, endpointHash, sealed } = checked.value;
    const now = this.deps.clock.now();
    const edge = customerPushEdge(this.deps.clock);
    const newId = this.deps.ids.next<'CustomerPushDevice'>();

    const saved = await this.deps.unitOfWork.run<
      { readonly device: CustomerPushDevice; readonly added: boolean },
      TurnOnCustomerPushDeviceFailure
    >(
      market,
      async () => {
        const known = await customerDevices.findByEndpoint(market, endpointHash);
        const ours = { accountId, sessionId, sealed, device: input.device, renewedAt: now };
        if (known !== null && known.accountId === accountId) {
          const device: CustomerPushDevice = { ...known, ...ours };
          if (await customerDevices.renew(market, device)) return ok({ device, added: false });
          // Deleted since it was read: kept anew below.
        } else if (known !== null) {
          await customerDevices.remove(market, known.accountId, known.id);
        }
        const kept = await customerDevices.ofAccount(market, accountId, edge);
        if (kept.length >= CUSTOMER_PUSH_DEVICES_PER_ACCOUNT) {
          return err({ code: 'notifications.push-device-limit' });
        }
        const device: CustomerPushDevice = { ...ours, id: newId, createdAt: now };
        await customerDevices.add(market, device, endpointHash);
        return ok({ device, added: true });
      },
      { isolation: 'serializable' },
    );
    if (!saved.ok) {
      this.log(context, saved.error.code);
      return saved;
    }
    const { device, added } = saved.value;
    const consent = await this.deps.legal.setOwnPushConsent(context, {
      granted: true,
      wording: input.wording,
    });
    if (!consent.ok) {
      if (added) {
        await this.deps.unitOfWork.run(market, async () =>
          ok(await customerDevices.remove(market, accountId, device.id)),
        );
      }
      this.log(context, consent.error.code);
      const refused = consent.error;
      return err(refused.code === 'validation.failed' ? refused : { code: 'access.denied' });
    }
    const kept = await this.deps.unitOfWork.run(
      market,
      async () => ok(await customerDevices.ofAccount(market, accountId, edge)),
      { readOnly: true },
    );
    if (!kept.ok) return kept;
    if (!kept.value.some((one) => one.id === device.id)) {
      if (kept.value.length === 0) {
        await this.deps.legal.setOwnPushConsent(context, { granted: false });
      }
      this.log(context, 'notifications.conflict');
      return err({ code: 'notifications.conflict' });
    }
    this.log(context, added ? 'added' : 'renewed', device);
    return ok(viewOfCustomerDevice(device, sessionId));
  }

  private log(context: CallContext, outcome: string, device?: CustomerPushDevice): void {
    this.#logger.log({
      msg: 'notifications.customer-push-device-turn-on',
      outcome,
      ...(device === undefined ? {} : { deviceId: device.id }),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
