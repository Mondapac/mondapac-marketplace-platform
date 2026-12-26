import type { CallContext } from '@mondapac/shared-kernel';
import type { StorefrontDependencies } from './storefront-dependencies';

/** Whether the request's Market may show sign-up forms to guests; no answer is no (fail closed). */
export const signUpFormsOn = (
  deps: Pick<StorefrontDependencies, 'guestSignUpForms'>,
  context: CallContext,
): boolean => deps.guestSignUpForms?.enabledIn(context.market.marketId) === true;
