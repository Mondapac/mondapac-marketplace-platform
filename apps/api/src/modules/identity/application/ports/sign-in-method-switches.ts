import type { CallContext } from '@mondapac/shared-kernel';
import type { SignInProviderName } from './sign-in-providers';

/**
 * The Market's switches of the buyer sign-in providers (Settings › Storefront › Buyer sign-in,
 * kept by `settings`). A provider works only when it is switched on here and configured
 * (`SignInProviders`); the email ways have no switch.
 */
export interface SignInMethodSwitches {
  /** The providers switched on; none when the switches cannot be read. Never throws. */
  switchedOn(context: CallContext): Promise<readonly SignInProviderName[]>;
}

/** Nest token of the {@link SignInMethodSwitches}. */
export const SIGN_IN_METHOD_SWITCHES_PORT = Symbol('SIGN_IN_METHOD_SWITCHES');
