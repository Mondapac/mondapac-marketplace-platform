import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { StreetMap } from '../ports/street-map-source';
import {
  openMap,
  SELLER_MAP_KEYS,
  type SellerMapDependencies,
  type SellerMapFailure,
} from '../seller-map-flow';

export type { StreetMap };

/**
 * `dashboard.view-street-map` (ADR-0074, ADR-0080): the street map under the seller map, for an admin
 * who may open that page. `off` too while the Market's `mapboxEnabled` is off, so the panel opens the
 * page's security policy and hands out a token only where the map is drawn.
 */
export class ViewStreetMap extends UseCase<Record<string, never>, StreetMap, SellerMapFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.view-street-map',
    rule: { kind: 'permissions', allOf: SELLER_MAP_KEYS },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerMapDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<StreetMap, SellerMapFailure>> {
    const opened = await openMap(this.deps, context, '30d');
    if (!opened.ok) return opened;
    const { mapboxEnabled } = opened.value.map.settings;
    return ok(mapboxEnabled ? this.deps.streetMap.of(context.market) : { state: 'off' });
  }
}
