import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile, SheetWriter } from '../../../../platform/list-export';
import { STOREFRONT_SLIDE_READ } from '../../contracts/permissions';
import { exportSliders, type SliderListFailure } from '../slider/slider-list-flow';
import type { SliderDependencies } from '../storefront-dependencies';

/**
 * `storefront.export-sliders`: the Sliders list as a CSV or XLSX file, the chosen sliders or what
 * the list's view and filters match. Same key as the list.
 */
export class ExportStorefrontSliders extends UseCase<
  { readonly query?: unknown },
  ExportFile,
  SliderListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.export-sliders',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies & { readonly sheetWriter: SheetWriter },
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return exportSliders(this.deps, context, input);
  }
}
