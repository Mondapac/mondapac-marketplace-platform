import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_TRANSLATION_APPROVE } from '../../contracts/permissions';
import { signNativeReview, type GateDependencies, type GateFailure } from '../gate-flow';

/** `languages.sign-native-review`: a native reviewer signs a language of the Market off, once, before or after it is published (design 6.2: they read a sample of its texts). The signer may not publish that language. Audited; refused in acting-as. Rule `permissions [languages.translation.approve]`. */
export class SignNativeReview extends UseCase<
  { readonly language?: unknown },
  { readonly signedAt: Temporal.Instant },
  GateFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.sign-native-review',
    rule: { kind: 'permissions', allOf: [LANGUAGES_TRANSLATION_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: GateDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly language?: unknown },
  ): Promise<Result<{ readonly signedAt: Temporal.Instant }, GateFailure>> {
    return signNativeReview(this.deps, context, input ?? {});
  }
}
