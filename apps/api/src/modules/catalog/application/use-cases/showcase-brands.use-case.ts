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

/** `catalog.showcase-brands`: the brand reads of a storefront showcase (search's buyer read and admin preview). Rule `anonymous`: active brands and live products only, public fields and ids. */
export class ShowcaseBrandsQuery extends UseCase<
  ShowcaseBrandsInput,
  ShowcaseBrandsAnswer,
  CatalogValidationFailed
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.showcase-brands',
    rule: { kind: 'anonymous' },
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
