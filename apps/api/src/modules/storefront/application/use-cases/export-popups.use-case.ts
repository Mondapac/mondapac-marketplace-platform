import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile, SheetWriter } from '../../../../platform/list-export';
import { STOREFRONT_POPUP_READ } from '../../contracts/permissions';
import { exportPopups } from '../popup-list-flow';
import type { PopupListFailure } from '../popup-list-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.export-popups`: the admin Popups list as a CSV or XLSX file, the chosen popups or
 * what the list's view and filters match (at most 10,000). Same key as the list.
 */
export class ExportStorefrontPopups extends UseCase<
  { readonly query?: unknown },
  ExportFile,
  PopupListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.export-popups',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies & { readonly sheetWriter: SheetWriter },
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return exportPopups(this.deps, context, input);
  }
}
