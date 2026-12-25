import type { CallContext } from '@mondapac/shared-kernel';

// How `settings` hands identity the admin's switches of the buyer sign-in providers. identity
// imports no module and settings imports identity, so settings binds them at start. Restricted:
// only settings' binding module imports this file (dependency-cruiser rule
// `sign-in-switches-binding-is-for-settings`); identity's index.ts does not export it.

export interface SignInSwitchesSource {
  /** The names of the providers switched on in the Market. Never throws. */
  switchedOn(context: CallContext): Promise<readonly string[]>;
}

export interface SignInSwitchesBinding {
  /** Until this is called every provider is off. */
  bind(source: SignInSwitchesSource): void;
}

/** Nest token of the {@link SignInSwitchesBinding}. */
export const IDENTITY_SIGN_IN_SWITCHES = Symbol('IDENTITY_SIGN_IN_SWITCHES');
