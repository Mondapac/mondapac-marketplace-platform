import type { MarketId } from '@mondapac/shared-kernel';

/**
 * Whether this Market may show sign-up forms to guests (Market config `guestSignUpForms`). Off until
 * what such a form needs is in place, so approving, resuming and serving one ask here (fail closed).
 */
export interface GuestSignUpForms {
  enabledIn(market: MarketId): boolean;
}

export const GUEST_SIGN_UP_FORMS = Symbol('STOREFRONT_GUEST_SIGN_UP_FORMS');
