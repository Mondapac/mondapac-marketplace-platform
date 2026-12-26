import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SignInProviderFlowSecrets, SignInProviderName } from '../ports/sign-in-providers';
import {
  ONE_TAP_FLOW_SECONDS,
  oneTapClientIdFor,
  type OneTapGateDependencies,
} from '../social/one-tap';

export interface StartOneTapInput {
  readonly provider: SignInProviderName;
}

export interface StartOneTapOutput {
  /** What the provider must put in the credential. */
  readonly nonce: string;
  /** The secret the nonce comes from: the controller sets it in a cookie only. */
  readonly flowSecret: string;
  readonly flowSeconds: number;
}

export type StartOneTapFailure = { readonly code: 'sign-in-provider.not-configured' };

export interface StartOneTapDependencies extends OneTapGateDependencies {
  readonly flowSecrets: SignInProviderFlowSecrets;
}

/**
 * The first step of Google One Tap (guest sign-up phase 4; rule `anonymous`): a new secret for this
 * browser and the nonce derived from it. Nothing is stored.
 */
export class StartOneTap extends UseCase<StartOneTapInput, StartOneTapOutput, StartOneTapFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.start-one-tap',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StartOneTapDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { provider }: StartOneTapInput,
  ): Promise<Result<StartOneTapOutput, StartOneTapFailure>> {
    if ((await oneTapClientIdFor(context, provider, this.deps)) === null) {
      return err({ code: 'sign-in-provider.not-configured' });
    }
    const flowSecret = this.deps.flowSecrets.issue();
    const nonce = this.deps.flowSecrets.oneTapNonce(flowSecret, context.market, provider);
    if (nonce === null) throw new Error('StartOneTap: a new flow secret does not derive');
    return ok({ nonce, flowSecret, flowSeconds: ONE_TAP_FLOW_SECONDS });
  }
}
