import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { parseEmailAddress, type EmailAddress } from '../../domain/email-address';
import type { SignInMethodSwitches } from '../ports/sign-in-method-switches';
import type {
  ProviderExchangeFailure,
  SignInProviderFlowSecrets,
  SignInProviderIntent,
  SignInProviderName,
  SignInProviders,
} from '../ports/sign-in-providers';

/** A provider's answer as it reaches a callback: the code, the state and the browser's secret. */
export interface ProviderCallbackInput {
  readonly provider: SignInProviderName;
  readonly code: string;
  readonly state: string;
  /** The flow cookie's secret. */
  readonly flowSecret: string;
}

/** The longest code and state accepted, so a request cannot post an unbounded value upstream. */
const MAX_CODE_LENGTH = 2048;
const MAX_STATE_LENGTH = 128;

export type ProviderCallbackFailure =
  | { readonly code: 'sign-in-provider.not-configured' }
  /** The flow cookie is missing or malformed, or the state is not this browser's (CSRF). */
  | { readonly code: 'flow.rejected' }
  | { readonly code: ProviderExchangeFailure }
  /** The provider did not verify the email, or the email is not one an account can hold. */
  | { readonly code: 'email.unverified' };

/** The provider's person, with the email it verified as an account email, or null (no email). */
export interface VerifiedProviderIdentity {
  readonly subject: string;
  readonly email: EmailAddress | null;
}

/**
 * The checks every provider callback runs before it reads an account (social sign-in): the
 * provider is configured for the Market and switched on (a switch turned off while the person was at
 * the provider ends the flow here); the flow secret has its shape and the state is the one
 * derived from it for this Market, provider and intent (compared in constant time), so a
 * callback started in another browser, or for the other intent, is refused before the code is
 * spent; the code is exchanged with the PKCE verifier and the ID token checked (nonce included);
 * a provider that names an email verified it, and it parses as an account email. A provider that
 * vouches for no email (Facebook) gives `email: null`: the caller opens an account only for a
 * known subject, never by an email.
 */
export async function verifyProviderCallback(
  context: CallContext,
  intent: SignInProviderIntent,
  input: ProviderCallbackInput,
  providers: SignInProviders,
  switches: SignInMethodSwitches,
  secrets: SignInProviderFlowSecrets,
): Promise<Result<VerifiedProviderIdentity, ProviderCallbackFailure>> {
  const { market } = context;
  if (
    !providers.configured(market).includes(input.provider) ||
    !(await switches.switchedOn(context)).includes(input.provider)
  ) {
    return err({ code: 'sign-in-provider.not-configured' });
  }
  if (
    input.code.length === 0 ||
    input.code.length > MAX_CODE_LENGTH ||
    input.state.length === 0 ||
    input.state.length > MAX_STATE_LENGTH
  ) {
    return err({ code: 'flow.rejected' });
  }
  const flow = secrets.derive(input.flowSecret, market, input.provider, intent);
  if (flow === null || !secrets.stateMatches(flow, input.state)) {
    return err({ code: 'flow.rejected' });
  }
  const exchanged = await providers.exchange(market, input.provider, input.code, flow);
  if (!exchanged.ok) return err({ code: exchanged.error });
  const { subject, email, emailVerified } = exchanged.value;
  if (email === null) return ok({ subject, email: null });
  const parsed = parseEmailAddress(email);
  if (!emailVerified || !parsed.ok) return err({ code: 'email.unverified' });
  return ok({ subject, email: parsed.value });
}
