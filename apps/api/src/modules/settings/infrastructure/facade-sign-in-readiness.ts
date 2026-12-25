import type { CallContext } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { SignInProviderReadiness } from '../application/ports/sign-in-provider-readiness';

/** {@link SignInProviderReadiness} through identity's facade; a refusal or a throw is "unknown". */
export class FacadeSignInReadiness implements SignInProviderReadiness {
  constructor(private readonly identity: IdentityFacade) {}

  async ready(context: CallContext): Promise<readonly string[] | null> {
    try {
      return await this.identity.readySignInProviders(context);
    } catch {
      return null;
    }
  }
}
