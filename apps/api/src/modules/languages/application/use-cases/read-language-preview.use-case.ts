import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PreviewSurface } from '../../domain/preview';
import {
  readPreview,
  type PreviewCatalogue,
  type PreviewDependencies,
  type PreviewFailure,
} from '../preview-flow';

export type { PreviewCatalogue } from '../preview-flow';

/** `languages.read-language-preview`: the buyer site or the seller panel's server reads the language and saved texts of a staff preview with its cookie (ADR-0057 decision 10), only while the preview is live, the admin's session is live, the admin still holds `languages.language.view` and the language is still a Draft or Published one; otherwise `languages.preview-invalid`. `surface` is the caller's own (its route says it, never the request). Rule `anonymous`: the cookie is the proof, and the admin is checked again here. */
export class ReadLanguagePreview extends UseCase<
  { readonly cookie?: unknown; readonly surface: PreviewSurface },
  PreviewCatalogue,
  PreviewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-language-preview',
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
  ): Promise<Result<PreviewCatalogue, PreviewFailure>> {
    return readPreview(this.deps, context, input.surface, input);
  }
}
