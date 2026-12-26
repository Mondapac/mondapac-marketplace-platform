import type { CallContext } from '@mondapac/shared-kernel';
import type { SignInMethodSwitches } from '../ports/sign-in-method-switches';
import type { SignInProviderName, SignInProviders } from '../ports/sign-in-providers';

/** How long a person may take over the confirm step, and how long its cookie lives. */
export const ONE_TAP_TICKET_SECONDS = 10 * 60;
/** How long the browser keeps the secret behind the nonce. */
export const ONE_TAP_FLOW_SECONDS = 10 * 60;

export interface OneTapGateDependencies {
  readonly signInProviders: SignInProviders;
  readonly signInSwitches: SignInMethodSwitches;
}

/**
 * The client id of the provider's One Tap window, or null while any of its conditions is missing: the
 * server's keys, the Market's redirect URI and `oneTap` switch, and the admin's switch of the
 * provider. Every One Tap use case asks again, so switching off also stops what is under way.
 */
export async function oneTapClientIdFor(
  context: CallContext,
  provider: SignInProviderName,
  deps: OneTapGateDependencies,
): Promise<string | null> {
  const clientId = deps.signInProviders.oneTapClientId(context.market, provider);
  if (clientId === null) return null;
  return (await deps.signInSwitches.switchedOn(context)).includes(provider) ? clientId : null;
}
