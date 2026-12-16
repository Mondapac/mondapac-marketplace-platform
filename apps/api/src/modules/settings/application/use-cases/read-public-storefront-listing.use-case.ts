import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  STOREFRONT_LISTING_AUTO_LOADS_CODE,
  STOREFRONT_LISTING_CODES,
  STOREFRONT_LISTING_MAX_PRODUCTS_CODE,
  STOREFRONT_LISTING_PAGE_SIZE_CODE,
  STOREFRONT_LISTING_STYLE_CODE,
  acceptedValue,
  findDefinition,
  type StorefrontListingStyle,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { readStoredSettings } from '../settings-flow';

/** How the buyer site's product pages bring more products (lazy load phase 1). */
export interface StorefrontListing {
  readonly style: StorefrontListingStyle;
  /** Products per load; also the page size of the numbered pages. */
  readonly pageSize: number;
  /** Automatic loads before the Load more button; 0 means the button never comes. */
  readonly autoLoads: number;
  /** The most products one page holds before a Next page link. */
  readonly maxProducts: number;
}

function valuesOf(pick: (code: string) => string): StorefrontListing {
  const value = (code: string): string => {
    const definition = findDefinition(code)!;
    // A stored value the definition no longer allows is that setting's safe value.
    return acceptedValue(definition, pick(code)) ?? definition.safeValue;
  };
  const number = (code: string) => Number(value(code));
  const pageSize = number(STOREFRONT_LISTING_PAGE_SIZE_CODE);
  return Object.freeze({
    style: value(STOREFRONT_LISTING_STYLE_CODE) as StorefrontListingStyle,
    pageSize,
    autoLoads: number(STOREFRONT_LISTING_AUTO_LOADS_CODE),
    // The cap is never below one load.
    maxProducts: Math.max(number(STOREFRONT_LISTING_MAX_PRODUCTS_CODE), pageSize),
  });
}

/** What the site uses when the store cannot be read: the numbered pages of today. */
export const STOREFRONT_LISTING_SAFE: StorefrontListing = valuesOf(
  (code) => findDefinition(code)!.safeValue,
);

/**
 * `settings.read-public-storefront-listing`: the Product listings tab for the buyer site's server
 * and pages. Rule `anonymous`: the numbers are public by nature (the page shows them) and the
 * answer is the same for every caller. A missing row is the default; an unreadable store answers
 * the numbered pages. Never an error.
 */
export class ReadPublicStorefrontListing extends UseCase<
  Record<string, never>,
  StorefrontListing,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-public-storefront-listing',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<StorefrontListing, never>> {
    const stored = await readStoredSettings(this.deps, context, STOREFRONT_LISTING_CODES);
    if (stored === null) return ok(STOREFRONT_LISTING_SAFE);
    return ok(valuesOf((code) => stored[code] ?? findDefinition(code)!.defaultValue));
  }
}
