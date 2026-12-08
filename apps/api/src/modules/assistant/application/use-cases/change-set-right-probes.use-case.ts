import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../../catalog';
import { INVENTORY_STOCK_EDIT } from '../../../inventory';
import { PRICING_PRICE_EDIT } from '../../../pricing';

type Held = Result<{ readonly held: true }, { readonly code: 'access.denied' }>;
const held = (context: CallContext): Promise<Held> => {
  void context;
  return Promise.resolve(ok({ held: true }));
};

// The change-set rights of the calling seller user (seller assistant design section 12), each
// asked of the use-case gate through a probe that reads and writes nothing: `access.denied` means
// "no". The use cases that save the values check their keys again when the seller saves.

/** `assistant.change-set-price-probe`: holds `pricing.price.edit`. */
export class ChangeSetPriceProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.change-set-price-probe',
    rule: { kind: 'permissions', allOf: [PRICING_PRICE_EDIT.key] },
  };
  constructor(gate: UseCaseGate) {
    super(gate);
  }
  protected handle(context: CallContext): Promise<Held> {
    return held(context);
  }
}

/** `assistant.change-set-stock-probe`: holds `inventory.stock.edit`. */
export class ChangeSetStockProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.change-set-stock-probe',
    rule: { kind: 'permissions', allOf: [INVENTORY_STOCK_EDIT.key] },
  };
  constructor(gate: UseCaseGate) {
    super(gate);
  }
  protected handle(context: CallContext): Promise<Held> {
    return held(context);
  }
}

/** `assistant.change-set-draft-probe`: holds `catalog.own-product.edit` (a new draft Offer). */
export class ChangeSetDraftProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.change-set-draft-probe',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
  };
  constructor(gate: UseCaseGate) {
    super(gate);
  }
  protected handle(context: CallContext): Promise<Held> {
    return held(context);
  }
}
