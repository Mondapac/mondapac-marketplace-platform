import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyerMapKey, BuyerMapKeySource } from '../ports/buyer-map-key-source';

/**
 * `shipping.view-buyer-map-key`: the public Mapbox token and style of the buyer site's Deliver to map, as
 * saved on Settings > Connections (ADR-0080). The site hands this token to every visitor's browser
 * anyway, so anyone may ask; no other key of the service is ever part of the answer.
 */
export class ViewBuyerMapKey extends UseCase<Record<string, never>, BuyerMapKey, never> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.view-buyer-map-key',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly keys: BuyerMapKeySource,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<BuyerMapKey, never>> {
    return Promise.resolve(ok(this.keys.of(context.market)));
  }
}
