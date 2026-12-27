import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  SIGN_IN_METHOD_CODES,
  SIGN_IN_METHOD_SWITCHES,
  findDefinition,
  type SwitchedSignInMethod,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { readStoredSettings } from '../settings-flow';

/** Whether each buyer sign-in provider is switched on in the Market. */
export type SignInMethodsSettings = Readonly<Record<SwitchedSignInMethod, boolean>>;

const settingsOf = (valueOf: (code: string) => string): SignInMethodsSettings =>
  Object.freeze(
    Object.fromEntries(
      Object.entries(SIGN_IN_METHOD_SWITCHES).map(([method, code]) => [
        method,
        valueOf(code) === 'on',
      ]),
    ) as Record<SwitchedSignInMethod, boolean>,
  );

/** Every provider off: buyers use their email. */
export const SIGN_IN_METHODS_SAFE: SignInMethodsSettings = settingsOf(
  (code) => findDefinition(code)!.safeValue,
);

/** The switches as stored now; an unreadable store answers every provider off. */
export async function signInMethodsNow(
  deps: SettingsDependencies,
  context: CallContext,
): Promise<SignInMethodsSettings> {
  const stored = await readStoredSettings(deps, context, SIGN_IN_METHOD_CODES);
  if (stored === null) return SIGN_IN_METHODS_SAFE;
  return settingsOf((code) => stored[code] ?? findDefinition(code)!.defaultValue);
}

/**
 * `settings.read-sign-in-methods`: the providers' switches for `identity`, through the settings
 * facade, on a buyer's sign-in request. Rule `anonymous`: no secret, the same for every caller.
 * Never an error: an unreadable store answers every provider off.
 */
export class ReadSignInMethods extends UseCase<
  Record<string, never>,
  SignInMethodsSettings,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-sign-in-methods',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<SignInMethodsSettings, never>> {
    return ok(await signInMethodsNow(this.deps, context));
  }
}
