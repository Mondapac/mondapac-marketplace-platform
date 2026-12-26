import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PreviewSurface } from '../../domain/preview';
import {
  redeemPreview,
  type PreviewDependencies,
  type PreviewFailure,
  type RedeemedPreview,
} from '../preview-flow';

export type { RedeemedPreview } from '../preview-flow';

/** `languages.redeem-language-preview`: the buyer site or the seller panel's server spends a preview link once and gets the preview cookie in its place (ADR-0057 decision 10). A spent, expired, ended or unknown link is `languages.preview-invalid`. `surface` is the caller's own (its route says it, never the request). Rule `anonymous`: the link token is the proof. */
export class RedeemLanguagePreview extends UseCase<
  { readonly token?: unknown; readonly surface: PreviewSurface },
  RedeemedPreview,
  PreviewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.redeem-language-preview',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly token?: unknown; readonly surface: PreviewSurface },
  ): Promise<Result<RedeemedPreview, PreviewFailure>> {
    return redeemPreview(this.deps, context, input.surface, input);
  }
}
