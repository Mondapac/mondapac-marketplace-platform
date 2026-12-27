import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AddressSearch } from '../ports/address-search';
import type { BuyerMapKey, BuyerMapKeySource } from '../ports/buyer-map-key-source';

export interface DeliverToSetup {
  readonly map: BuyerMapKey;
  /** The country the address search looks in (lower case); null: there is no search. */
  readonly searchCountry: string | null;
}

/**
 * `shipping.view-buyer-map-key`: the public Mapbox token and style of the buyer site's Deliver to map, as
 * saved on Settings > Connections (ADR-0080). The site hands this token to every visitor's browser
 * anyway, so anyone may ask; no other key is ever part of the answer. With it comes whether the address
 * search works, and in which country.
 */
export class ViewBuyerMapKey extends UseCase<Record<string, never>, DeliverToSetup, never> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.view-buyer-map-key',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly keys: BuyerMapKeySource,
    private readonly search: Pick<AddressSearch, 'countryOf'>,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<DeliverToSetup, never>> {
    return Promise.resolve(
      ok({
        map: this.keys.of(context.market),
        searchCountry: this.search.countryOf(context.market),
      }),
    );
  }
}
