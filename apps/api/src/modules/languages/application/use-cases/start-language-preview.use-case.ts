import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_VIEW } from '../../contracts/permissions';
import {
  startPreview,
  type PreviewDependencies,
  type PreviewFailure,
  type StartedPreview,
} from '../preview-flow';

export type { StartedPreview } from '../preview-flow';

/** `languages.start-language-preview`: an admin starts a one-hour staff preview of a Draft or Published language of the Market on the buyer site (ADR-0057 decision 10), or of any added language in the seller panel (`surface`). Answers the one-time link (token in it, stored hashed only) and its expiry; bound to the admin's account and session. Refused in acting-as; audit row without the token. Rule `permissions [languages.language.view]`. */
export class StartLanguagePreview extends UseCase<
  { readonly language?: unknown; readonly surface?: unknown },
  StartedPreview,
  PreviewFailure
> {
  // Also the rule every read of the preview asks again (design 6.5: preview is
  // `languages.language.view`).
  static override readonly access: AccessDeclaration = {
    name: 'languages.start-language-preview',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly language?: unknown; readonly surface?: unknown },
  ): Promise<Result<StartedPreview, PreviewFailure>> {
    return startPreview(this.deps, context, input ?? {});
  }
}
