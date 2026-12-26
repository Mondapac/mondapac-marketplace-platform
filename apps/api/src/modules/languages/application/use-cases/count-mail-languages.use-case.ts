import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { countMailLanguages } from '../mail-text-sync-flow';
import type { TranslationsDependencies } from '../translations-dependencies';

/** `languages.count-mail-languages`: in how many added languages of the Market one mail has a translation, for "Translations (N languages)" in the editor of the email texts. Null for a name that is no mail's. Rule `anonymous`: a number only; the asking use case has its own rule. */
export class CountMailLanguages extends UseCase<{ readonly mail: unknown }, number | null, never> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.count-mail-languages',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TranslationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly mail: unknown },
  ): Promise<Result<number | null, never>> {
    return ok(await countMailLanguages(this.deps, context, input?.mail));
  }
}
