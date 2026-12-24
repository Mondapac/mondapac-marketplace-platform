import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ShippingDependencies } from '../shipping-dependencies';

export type DeliveryAreaFailure =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  /** The service areas could not be read: nobody can say, so the answer is not "no". */
  | { readonly code: 'shipping.unavailable' };

export interface DeliveryAreaView {
  readonly delivers: boolean;
  /**
   * The Market's region (state) code of the postcode, whether or not it is delivered to; null when
   * the Market's table does not hold the postcode, or the Market has no table.
   */
  readonly region: string | null;
  /** The code of the ServiceArea the postcode is delivered to in; null when it is not delivered to. */
  readonly area: string | null;
}

/** A postcode as a person types it: 1 to 16 printable ASCII characters (spaces allowed). */
const POSTCODE = /^[\x20-\x7e]{1,16}$/u;

/**
 * `shipping.delivery-area`: whether the Market delivers to a postcode (ADR-0005 decision 7), and the
 * region the postcode is in. The answer is Market configuration, which is public, so anyone may ask; nothing about a
 * person is read or stored. The storefront asks before checkout, and checkout asks again for the
 * chosen address.
 */
export class DeliveryArea extends UseCase<
  { readonly postcode: unknown },
  DeliveryAreaView,
  DeliveryAreaFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.delivery-area',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShippingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly postcode: unknown },
  ): Promise<Result<DeliveryAreaView, DeliveryAreaFailure>> {
    const postcode = typeof input?.postcode === 'string' ? input.postcode.trim() : '';
    if (!POSTCODE.test(postcode)) {
      return err({ code: 'validation.failed', fields: [{ path: 'postcode', code: 'format' }] });
    }
    const answer = await this.deps.policy.deliveryAnswer(context.market, postcode);
    if (answer === null) return err({ code: 'shipping.unavailable' });
    return ok({
      delivers: answer.area !== null,
      region: this.deps.policy.regionOfPostcode(context.market, postcode),
      area: answer.area,
    });
  }
}
