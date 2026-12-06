import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { TranslationsDependencies } from '../translations-dependencies';
import { readCatalogueVersion } from '../translations-flow';

/** `languages.read-catalogue-version`: the catalogue version alone, the cheap read the site makes (with a short time to live) before it fetches a body. Same answers as the catalogue. Rule `anonymous`. */
export class ReadCatalogueVersion extends UseCase<
  { readonly language?: unknown },
  { readonly language: string; readonly version: number } | null,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-catalogue-version',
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
    input: { readonly language?: unknown },
  ): Promise<Result<{ readonly language: string; readonly version: number } | null, never>> {
    return ok(await readCatalogueVersion(this.deps, context, input ?? {}));
  }
}
