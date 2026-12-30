import type { CallContext } from '@mondapac/shared-kernel';

/**
 * Whether this Market may show sign-up forms to guests: the legal topic `guest-sign-up-forms` of the
 * Adviser answers page. Closed until an admin records the answer, so approving, resuming and serving
 * one ask here (fail closed). It opens a unit of its own: ask before one, never inside.
 */
export interface GuestSignUpForms {
  openIn(context: CallContext): Promise<boolean>;
}

export const GUEST_SIGN_UP_FORMS = Symbol('STOREFRONT_GUEST_SIGN_UP_FORMS');
