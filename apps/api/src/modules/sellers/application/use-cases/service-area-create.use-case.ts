import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SERVICE_AREA_MANAGE } from '../../contracts/permissions';
import { ServiceAreaCreated } from '../../domain/audit';
import { AREA_CODE, parseAreaForm, parseFleets } from '../service-areas/area-draft';
import { areaTargetId } from '../../../../platform/market-config/area-target-id';
import type {
  ServiceAreaSaved,
  ServiceAreaEditFailure,
  ServiceAreaEditorDependencies,
} from '../service-areas/area-editor';
import {
  outlineWrite,
  sameList,
  checkInUnit,
  AreaSaveSteps,
  moveSellers,
  reasonMissing,
} from '../service-areas/area-editor';

/**
 * `sellers.service-area-create` (ADR-0060 decisions 4 and 5, phase 3): an admin adds an area.
 * Rule `permissions [sellers.service-area.manage]` (protected) with a fresh two-step code
 * (`sellers.service-area.save`); admin population only, never in an acting-as session. Body:
 * `code` (fixed for ever), `name` (English), `region`, `postcodes`, optional `note`. In one unit
 * under the Market's exclusive area-set lock: a code any area has (archived ones too) is
 * `service-area.code-taken`; an entry against the pattern, the region or another area is
 * `service-area.postcodes-refused` with the entries. The area starts with both switches off, its
 * outline built from the bundled file, a `created` history row and one audit row.
 */
export class ServiceAreaCreateUseCase extends UseCase<
  { readonly body?: unknown },
  ServiceAreaSaved,
  ServiceAreaEditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.service-area-create',
    rule: { kind: 'permissions', allOf: [SELLERS_SERVICE_AREA_MANAGE.key] },
  };

  readonly #steps: AreaSaveSteps;

  constructor(
    gate: UseCaseGate,
    private readonly deps: ServiceAreaEditorDependencies,
  ) {
    super(gate);
    this.#steps = new AreaSaveSteps(deps, 'sellers.service-area-create');
  }

  protected handle(
    context: CallContext,
    input: { readonly body?: unknown },
  ): Promise<Result<ServiceAreaSaved, ServiceAreaEditFailure>> {
    return this.#steps.run(context, (by) => this.save(context, by, input));
  }

  private async save(
    context: CallContext,
    by: string,
    input: { readonly body?: unknown },
  ): Promise<Result<ServiceAreaSaved, ServiceAreaEditFailure>> {
    const { market } = context;
    const rules = this.deps.serviceAreaRules.rulesOf(market);
    const parsed = parseAreaForm(input?.body, ['code', 'fleets'], rules.regions);
    const fleets = parseFleets(parsed.raw, rules.fleets, parsed.fields) ?? [];
    const code = parsed.raw['code'];
    if (typeof code !== 'string') {
      parsed.fields.push({ path: 'code', code: code === undefined ? 'required' : 'type' });
    } else if (!AREA_CODE.test(code)) {
      parsed.fields.push({ path: 'code', code: 'format' });
    }
    if (parsed.form === null || parsed.fields.length > 0 || typeof code !== 'string') {
      return err({ code: 'validation.failed', fields: parsed.fields });
    }
    const form = parsed.form;
    const { unitOfWork, serviceAreaStore, serviceAreaLock, audit, ids, clock } = this.deps;
    const pre = await this.#steps.preflight(context, async () => {
      if ((await serviceAreaStore.findArea(market, code)) !== null) {
        return err({ code: 'service-area.code-taken' });
      }
      const check = await checkInUnit(this.deps, context, form, null, code);
      if (check.problems.length > 0) {
        return err({ code: 'service-area.postcodes-refused', problems: check.problems });
      }
      const missing = reasonMissing(check.plan, form.note);
      if (missing !== null) return err(missing);
      return ok(check.entries);
    });
    if (!pre.ok) return pre;
    const outline = this.#steps.outlineFor(context, form);
    if (!outline.ok) return outline;
    return unitOfWork.run<ServiceAreaSaved, ServiceAreaEditFailure>(market, async () => {
      await serviceAreaLock.lock(market, 'exclusive');
      if ((await serviceAreaStore.findArea(market, code)) !== null) {
        return err({ code: 'service-area.code-taken' });
      }
      const check = await checkInUnit(this.deps, context, form, null, code);
      if (check.problems.length > 0) {
        return err({ code: 'service-area.postcodes-refused', problems: check.problems });
      }
      const missing = reasonMissing(check.plan, form.note);
      if (missing !== null) return err(missing);
      const spent = await this.#steps.spend(context);
      if (!spent.ok) return spent;
      const created = await serviceAreaStore.insertCreated(
        market,
        {
          code,
          names: { en: form.name },
          region: form.region,
          postcodes: check.entries,
          outline: sameList(check.entries, outline.value.entries)
            ? outlineWrite(outline.value.preview, check.entries)
            : null,
          fleets,
          by,
          note: form.note,
        },
        { ids, clock },
      );
      if (!created) return err({ code: 'service-area.code-taken' });
      const sellersMoved = await moveSellers(this.deps, context, check.plan, 1);
      await audit.record(
        context,
        ServiceAreaCreated.entry(areaTargetId(market, code), {
          after: {
            version: 1,
            postcodeEntries: check.entries.length,
            postcodeCount: check.postcodeCount,
            outline: outline.value.preview !== null,
            fleetCount: fleets.length,
            sellersMoved,
            stepUpVerifiedAt: spent.value.verifiedAt,
          },
        }),
      );
      return ok({ code, version: 1, changed: true });
    });
  }
}
