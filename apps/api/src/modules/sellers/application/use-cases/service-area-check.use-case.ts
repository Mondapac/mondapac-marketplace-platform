import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { StoredServiceArea } from '../../../../platform/market-config/service-area-store';
import { SELLERS_SERVICE_AREA_MANAGE } from '../../contracts/permissions';
import { AREA_CODE, parseAreaForm } from '../service-areas/area-draft';
import { NEW_AREA } from '../service-areas/seller-moves';
import type {
  ServiceAreaOutlinePreview,
  ServiceAreaCheckResult,
  ServiceAreaEditFailure,
  ServiceAreaCheckDependencies,
} from '../service-areas/area-editor';
import { adminOnly, previewOf, checkInUnit } from '../service-areas/area-editor';

/**
 * `sellers.service-area-check` (ADR-0060 phase 3): the Check button of the area form. Checks the
 * postcode list against the Market's pattern, the region's ranges and every other area, counts the
 * sellers an edit would move, and builds the outline preview from the bundled postal-area file.
 * Writes nothing. Rule `permissions [sellers.service-area.manage]`, admin population, not in an
 * acting-as session. The body is the form (`name`, `region`, `postcodes`, `note`) and, for an
 * edit, the area's `code`.
 */
export class ServiceAreaCheck extends UseCase<
  { readonly body?: unknown },
  ServiceAreaCheckResult,
  ServiceAreaEditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.service-area-check',
    rule: { kind: 'permissions', allOf: [SELLERS_SERVICE_AREA_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ServiceAreaCheckDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly body?: unknown },
  ): Promise<Result<ServiceAreaCheckResult, ServiceAreaEditFailure>> {
    if (adminOnly(context) === null) return err({ code: 'access.denied' });
    const { market } = context;
    const parsed = parseAreaForm(
      input?.body,
      ['code', 'fleets'],
      this.deps.serviceAreaRules.rulesOf(market).regions,
    );
    const code = parsed.raw['code'];
    if (code !== undefined && (typeof code !== 'string' || !AREA_CODE.test(code))) {
      parsed.fields.push({ path: 'code', code: 'format' });
    }
    if (parsed.form === null || parsed.fields.length > 0) {
      return err({ code: 'validation.failed', fields: parsed.fields });
    }
    const form = parsed.form;
    let read;
    try {
      read = await this.deps.unitOfWork.run<
        Omit<ServiceAreaCheckResult, 'outline'>,
        ServiceAreaEditFailure
      >(
        market,
        async () => {
          let editing: StoredServiceArea | null = null;
          if (typeof code === 'string') {
            editing = await this.deps.serviceAreaStore.findArea(market, code);
            if (editing === null || editing.archived)
              return err({ code: 'service-area.not-found' });
          }
          const checked = await checkInUnit(
            this.deps,
            context,
            form,
            editing,
            editing?.code ?? NEW_AREA,
          );
          // The planned writes stay inside: the answer carries only the summary.
          return ok({
            entries: checked.entries,
            postcodeCount: checked.postcodeCount,
            problems: checked.problems,
            sellerCount: checked.sellerCount,
            shrinks: checked.shrinks,
            movesSellers: checked.movesSellers,
            sellers: checked.sellers,
          });
        },
        { readOnly: true },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
    if (!read.ok) return read;
    let outline: ServiceAreaOutlinePreview | null;
    try {
      outline = previewOf(this.deps, context, read.value.entries);
    } catch {
      return err({ code: 'access.unavailable' });
    }
    return ok({ ...read.value, outline });
  }
}
