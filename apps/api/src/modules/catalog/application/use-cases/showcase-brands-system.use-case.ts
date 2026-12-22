import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CatalogValidationFailed,
  ShowcaseBrandsAnswer,
  ShowcaseBrandsInput,
} from '../../contracts/catalog.facade';
import {
  readShowcaseBrands,
  type ShowcaseBrandsDependencies,
} from '../brands/showcase-brands-read';

/** `showcaseBrands` for search's showcase health job: rule `system`, the same answer. */
export class ShowcaseBrandsSystemQuery extends UseCase<
  ShowcaseBrandsInput,
  ShowcaseBrandsAnswer,
  CatalogValidationFailed
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.showcase-brands-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShowcaseBrandsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ShowcaseBrandsInput,
  ): Promise<Result<ShowcaseBrandsAnswer, CatalogValidationFailed>> {
    return readShowcaseBrands(this.deps, context, input);
  }
}
