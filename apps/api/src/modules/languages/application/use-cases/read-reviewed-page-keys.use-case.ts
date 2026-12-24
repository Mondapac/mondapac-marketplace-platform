import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { TranslationsDependencies } from '../translations-dependencies';
import { readReviewedPageKeys } from '../translations-flow';

/** `languages.read-reviewed-page-keys`: which of up to 3000 storefront page keys have a Reviewed text, for every Published language of the Market but the default one. Answers null for a key that is not a page's. Rule `anonymous`: keys only, of texts that are published. */
export class ReadReviewedPageKeys extends UseCase<
  { readonly keys?: unknown },
  Readonly<Record<string, readonly string[]>> | null,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-reviewed-page-keys',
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
    input: { readonly keys?: unknown },
  ): Promise<Result<Readonly<Record<string, readonly string[]>> | null, never>> {
    return ok(await readReviewedPageKeys(this.deps, context, input ?? {}));
  }
}
