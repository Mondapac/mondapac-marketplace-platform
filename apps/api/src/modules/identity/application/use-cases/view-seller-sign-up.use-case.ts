import { ok, type CallContext, type Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SellerSignUpSwitch } from '../../../../platform/market-config/seller-sign-up-switch';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';

/** What a seller sign-up page needs to know before anyone types. */
export interface SellerSignUpView {
  /** Whether a new seller account can be created in the Market now. */
  readonly open: boolean;
  readonly password: { readonly minLength: number; readonly maxLength: number };
  /** The scheme of the Market's business number (`abn`), or null when it has none. */
  readonly businessIdentifierScheme: string | null;
}

/** The ports the use case needs, bound by `IdentityModule`. */
export interface ViewSellerSignUpDependencies {
  readonly policy: IdentityMarketPolicy;
  readonly signUpSwitch: SellerSignUpSwitch;
}

/**
 * `identity.view-seller-sign-up`: the seller sign-up pages (the buyer site's `/sell` and the seller
 * panel's `/sign-up`) read whether the Market takes new sellers and which rules the form shows. The
 * answer is public, the same for every visitor; `RegisterSeller` still
 * checks all of it itself. A Market that offers no seller sign-up at all (no seller sessions or no
 * confirmation link) reads as closed. Reads no account.
 */
export class ViewSellerSignUp extends UseCase<Record<string, never>, SellerSignUpView, never> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.view-seller-sign-up',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewSellerSignUpDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<SellerSignUpView, never>> {
    const { market } = context;
    const { policy, signUpSwitch } = this.deps;
    const { minLength, maxLength } = policy.passwordRules(market, 'seller');
    return ok({
      open:
        policy.sessionLifetime(market, 'seller') !== null &&
        policy.linkLifetimeMinutes(market, 'verify-email') !== null &&
        (await signUpSwitch.isOpen(context)),
      password: { minLength, maxLength },
      businessIdentifierScheme: policy.sellerIdentifierScheme(market),
    });
  }
}
