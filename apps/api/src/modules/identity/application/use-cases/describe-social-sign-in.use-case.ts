import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LinkTargets } from '../ports/link-secrets';
import type { SignInMethodSwitches } from '../ports/sign-in-method-switches';
import type { SignInProviderName, SignInProviders } from '../ports/sign-in-providers';
import { oneTapClientIdFor } from '../social/one-tap';

export interface DescribeSocialSignInOutput {
  /** The providers configured for the Market and switched on; empty hides every button. */
  readonly providers: readonly SignInProviderName[];
  /** The providers configured for the Market, whatever their switches (the admin page). */
  readonly ready: readonly SignInProviderName[];
  /**
   * The storefront page a provider callback sends the browser back to (the Market's customer
   * sign-in page), or null when the Market configures none: then no flow can end.
   */
  readonly returnPage: string | null;
  /** Google's public client id for its One Tap window, or null while One Tap is off. */
  readonly googleOneTapClientId: string | null;
}

export interface DescribeSocialSignInDependencies {
  readonly signInProviders: SignInProviders;
  readonly signInSwitches: SignInMethodSwitches;
  readonly targets: LinkTargets;
}

/**
 * What the storefront needs to offer social sign-in (rule `anonymous`): the providers configured
 * for the Market and switched on, and the page every callback returns to.
 */
export class DescribeSocialSignIn extends UseCase<
  Record<string, never>,
  DescribeSocialSignInOutput,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.describe-social-sign-in',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DescribeSocialSignInDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<DescribeSocialSignInOutput, never>> {
    const returnPage = this.deps.targets.target(context.market, 'customer', 'sign-in');
    const ready = returnPage === null ? [] : this.deps.signInProviders.configured(context.market);
    const on = ready.length === 0 ? [] : await this.deps.signInSwitches.switchedOn(context);
    const providers = ready.filter((name) => on.includes(name));
    return ok({
      providers,
      ready,
      returnPage,
      googleOneTapClientId: providers.includes('google')
        ? await oneTapClientIdFor(context, 'google', this.deps)
        : null,
    });
  }
}
