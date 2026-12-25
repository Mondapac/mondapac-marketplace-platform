import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_SIGN_IN_METHODS_VIEW } from '../../contracts/permissions';
import {
  SIGN_IN_METHOD_CODES,
  SIGN_IN_METHOD_SWITCHES,
  type SwitchedSignInMethod,
} from '../../domain/definitions';
import type { SignInProviderReadiness } from '../ports/sign-in-provider-readiness';
import type { SettingsDependencies } from '../settings-dependencies';
import { viewSettings, type SettingsFailure, type SettingView } from '../settings-flow';

export interface SignInMethodStatus {
  readonly method: SwitchedSignInMethod;
  /** The setting that switches it. */
  readonly code: string;
  /** Whether the server is set up for it (keys and redirect URI); null when it cannot be told. */
  readonly ready: boolean | null;
}

export interface SignInMethodsView {
  readonly settings: readonly SettingView[];
  readonly methods: readonly SignInMethodStatus[];
}

/**
 * `settings.view-sign-in-methods`: an admin reads the Storefront › Buyer sign-in page: each
 * provider's switch with its version, and whether the server is set up for it. The buyer site
 * shows a provider only when both hold. No key or client id is ever part of the answer.
 */
export class ViewSignInMethods extends UseCase<
  Record<string, never>,
  SignInMethodsView,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-sign-in-methods',
    rule: { kind: 'permissions', allOf: [SETTINGS_SIGN_IN_METHODS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: {
      readonly settings: SettingsDependencies;
      readonly readiness: SignInProviderReadiness;
    },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SignInMethodsView, SettingsFailure>> {
    const settings = await viewSettings(this.deps.settings, context, SIGN_IN_METHOD_CODES);
    if (!settings.ok) return settings;
    const ready = await this.deps.readiness.ready(context);
    const methods = (
      Object.entries(SIGN_IN_METHOD_SWITCHES) as [SwitchedSignInMethod, string][]
    ).map(([method, code]) => ({
      method,
      code,
      ready: ready === null ? null : ready.includes(method),
    }));
    return ok({ settings: settings.value, methods });
  }
}
