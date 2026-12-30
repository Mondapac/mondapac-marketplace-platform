import type { CallContext } from '@mondapac/shared-kernel';
import type { StorefrontDependencies } from './storefront-dependencies';

/** Ports that were asked by {@link withSignUpForms}: the type makes a flow ask before it reads. */
export interface SignUpFormsAsked {
  readonly signUpFormsOpen: boolean;
}

/**
 * The same ports with the answer to "may this Market show sign-up forms to guests" beside them. A
 * flow asks once, before its unit of work, because the answer is read in a unit of its own.
 */
export async function withSignUpForms<T extends Pick<StorefrontDependencies, 'guestSignUpForms'>>(
  deps: T,
  context: CallContext,
): Promise<T & SignUpFormsAsked> {
  return { ...deps, signUpFormsOpen: (await deps.guestSignUpForms?.openIn(context)) === true };
}

/** What {@link withSignUpForms} was told. */
export const signUpFormsOn = (deps: SignUpFormsAsked): boolean => deps.signUpFormsOpen;
