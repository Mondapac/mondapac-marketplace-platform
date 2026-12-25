import type { CallContext } from '@mondapac/shared-kernel';
import type { SignInMethodSwitches } from '../../application/ports/sign-in-method-switches';
import {
  SIGN_IN_PROVIDERS,
  type SignInProviderName,
} from '../../application/ports/sign-in-providers';
import type {
  SignInSwitchesBinding,
  SignInSwitchesSource,
} from '../../contracts/sign-in-switches.binding';

/**
 * {@link SignInMethodSwitches} that `settings` binds at start (identity imports no module). Closed
 * until then: no provider is on.
 */
export class LateBoundSignInMethodSwitches implements SignInMethodSwitches, SignInSwitchesBinding {
  #source: SignInSwitchesSource | null = null;

  bind(source: SignInSwitchesSource): void {
    this.#source = source;
  }

  async switchedOn(context: CallContext): Promise<readonly SignInProviderName[]> {
    if (this.#source === null) return [];
    const on = await this.#source.switchedOn(context);
    return SIGN_IN_PROVIDERS.filter((provider) => on.includes(provider));
  }
}
