import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile, SheetWriter } from '../../../../platform/list-export';
import { STOREFRONT_SHOWCASE_READ } from '../../contracts/permissions';
import { exportShowcases } from '../showcase-list-flow';
import type { ShowcaseListFailure } from '../showcase-list-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.export-showcases`: the admin showcase library as a CSV or XLSX file, the chosen showcases or
 * what the list's view and filters match (at most 10,000). Same key as the list.
 */
export class ExportStorefrontShowcases extends UseCase<
  { readonly query?: unknown },
  ExportFile,
  ShowcaseListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.export-showcases',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies & { readonly sheetWriter: SheetWriter },
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return exportShowcases(this.deps, context, input);
  }
}
