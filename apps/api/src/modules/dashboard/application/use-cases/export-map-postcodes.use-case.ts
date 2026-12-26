import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  buildExportFile,
  checkExportSize,
  type ExportCell,
  type ExportFile,
  type ExportFormat,
  type ExportTooLarge,
  type SheetWriter,
} from '../../../../platform/list-export';
import { selectMapPostcodes, type MapPostcodeSelection } from '../map-postcode-list';
import { type MapPostcodeListRow } from '../../domain/map-postcodes';
import type { SellerMapDependencies, SellerMapFailure } from '../seller-map-flow';
import { MAP_COVERAGE_KEYS } from './view-seller-map-coverage.use-case';

export interface ExportMapPostcodesInput extends MapPostcodeSelection {
  readonly format: ExportFormat;
  /** The ticked rows; null: every row of the filter. */
  readonly postcodes: readonly string[] | null;
}

export type ExportMapPostcodesFailure = SellerMapFailure | ExportTooLarge;

/** The rows of the file: a header, then the postcodes. */
async function* groupsOf(header: readonly string[], rows: readonly (readonly ExportCell[])[]) {
  await Promise.resolve();
  yield [header];
  yield rows;
}

/**
 * `dashboard.export-map-postcodes` (seller map PR 6): the same list as a file of three columns, the
 * postcode, its council and its distance. No sales and no store name are ever in it (build brief, PR
 * 6), so it needs the keys of Coverage whatever view it is asked from.
 */
export class ExportMapPostcodes extends UseCase<
  ExportMapPostcodesInput,
  ExportFile,
  ExportMapPostcodesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.export-map-postcodes',
    rule: { kind: 'permissions', allOf: MAP_COVERAGE_KEYS },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerMapDependencies & { readonly sheetWriter: SheetWriter },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { format, postcodes, ...selection }: ExportMapPostcodesInput,
  ): Promise<Result<ExportFile, ExportMapPostcodesFailure>> {
    const selected = await selectMapPostcodes(this.deps, context, selection);
    if (!selected.ok) return selected;
    const { settings } = selected.value;
    const asked = postcodes === null ? null : new Set(postcodes);
    const rows = selected.value.rows.filter(({ postcode }) => asked?.has(postcode) ?? true);
    // In the order of the sales the file would tell their ranking to whoever is sent it.
    if (selection.sort === 'gmv') {
      rows.sort((a, b) => (a.postcode < b.postcode ? -1 : a.postcode > b.postcode ? 1 : 0));
    }
    const fits = checkExportSize(rows.length, rows.length);
    if (!fits.ok) return fits;
    const councils = settings.councilLabel;
    const line = ({ postcode, council, distance }: MapPostcodeListRow): ExportCell[] => [
      postcode,
      ...(councils === null ? [] : [council]),
      distance?.nearest ?? null,
    ];
    const header = [
      settings.postcodeLabel,
      ...(councils === null ? [] : [councils]),
      `Distance to the nearest seller (${settings.coverage.unit})`,
    ];
    return ok(
      buildExportFile({
        format,
        baseName: 'postcode-coverage',
        sheetName: 'Coverage',
        day: this.deps.clock.now().toString().slice(0, 10),
        groups: groupsOf(header, rows.map(line)),
        sheetWriter: this.deps.sheetWriter,
      }),
    );
  }
}
