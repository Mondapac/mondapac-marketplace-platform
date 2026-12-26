import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PreviewSurface } from '../../domain/preview';
import { endPreview, type PreviewDependencies } from '../preview-flow';

/** `languages.end-language-preview`: Exit on the buyer site or the seller panel's server closes the staff preview of its cookie (ADR-0057 decision 10). Always answers; `ended` is false when there was nothing open. `surface` is the caller's own (its route says it, never the request). Rule `anonymous`: the cookie is the proof. */
export class EndLanguagePreview extends UseCase<
  { readonly cookie?: unknown; readonly surface: PreviewSurface },
  { readonly ended: boolean },
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.end-language-preview',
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
    input: { readonly cookie?: unknown; readonly surface: PreviewSurface },
  ): Promise<Result<{ readonly ended: boolean }, never>> {
    return endPreview(this.deps, context, input.surface, input);
  }
}
