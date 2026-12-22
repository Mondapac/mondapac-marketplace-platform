import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile, SheetWriter } from '../../../../platform/list-export';
import { STOREFRONT_PAGE_READ } from '../../contracts/permissions';
import { exportPageRows } from '../page-list-flow';
import type { PageListFailure } from '../page-list-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.export-page-rows`: An admin exports the Pages list as a CSV or XLSX file, the chosen pages or what the list's view and filters match (at most 10,000). Same key as the list. */
export class ExportStorefrontPageRows extends UseCase<
  { readonly query?: unknown },
  ExportFile,
  PageListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.export-page-rows',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies & { readonly sheetWriter: SheetWriter },
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return exportPageRows(this.deps, context, input);
  }
}
