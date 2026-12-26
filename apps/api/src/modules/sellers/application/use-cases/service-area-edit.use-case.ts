import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SERVICE_AREA_MANAGE } from '../../contracts/permissions';
import { ServiceAreaEdited } from '../../domain/audit';
import { AREA_CODE, isVersion, parseAreaForm, parseFleets } from '../service-areas/area-draft';
import { areaTargetId } from '../../../../platform/market-config/area-target-id';
import type {
  ServiceAreaEditInput,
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

/** The failures every route of the area editor answers (the controller maps them). */
export type { ServiceAreaEditFailure } from '../service-areas/area-editor';

/**
 * `sellers.service-area-edit` (ADR-0060 phase 3): an admin changes an area's English name, region
 * and postcodes. Same rule, step-up and lock as the create. Body: `expectedVersion`, `name`,
 * `region`, `postcodes`, optional `fleets` (phase 5: the city fleets that serve the area; absent
 * keeps them) and optional `note`. An unknown or archived area is `service-area.not-found`,
 * another version `conflict.stale`, nothing different `changed: false`. A list that drops a postcode
 * moves the sellers whose postcode now falls in or out of the area (ADR-0060 decision 7, phase 4):
 * their stored area code follows, each gets an audit row, the area's history row counts them, and
 * such a save needs a reason in `note` (`service-area.reason-required`). The
 * code never changes; translations of the name are kept; the outline is rebuilt when the postcodes
 * change; one history row (kind `postcodes`, else `region`, else `fleets`, else `names`, with the
 * changed fields before and after) and one audit row are written.
 */
export class ServiceAreaEditUseCase extends UseCase<
  ServiceAreaEditInput,
  ServiceAreaSaved,
  ServiceAreaEditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.service-area-edit',
    rule: { kind: 'permissions', allOf: [SELLERS_SERVICE_AREA_MANAGE.key] },
  };

  readonly #steps: AreaSaveSteps;

  constructor(
    gate: UseCaseGate,
    private readonly deps: ServiceAreaEditorDependencies,
  ) {
    super(gate);
    this.#steps = new AreaSaveSteps(deps, 'sellers.service-area-edit');
  }

  protected handle(
    context: CallContext,
    input: ServiceAreaEditInput,
  ): Promise<Result<ServiceAreaSaved, ServiceAreaEditFailure>> {
    return this.#steps.run(context, (by) => this.save(context, by, input));
  }

  private async save(
    context: CallContext,
    by: string,
    input: ServiceAreaEditInput,
  ): Promise<Result<ServiceAreaSaved, ServiceAreaEditFailure>> {
    const { market } = context;
    if (typeof input?.code !== 'string' || !AREA_CODE.test(input.code)) {
      return err({ code: 'service-area.not-found' });
    }
    const code = input.code;
    const rules = this.deps.serviceAreaRules.rulesOf(market);
    const parsed = parseAreaForm(input.body, ['expectedVersion', 'fleets'], rules.regions);
    const fleets = parseFleets(parsed.raw, rules.fleets, parsed.fields);
    const expectedVersion = parsed.raw['expectedVersion'];
    if (!isVersion(expectedVersion)) {
      parsed.fields.push({
        path: 'expectedVersion',
        code: expectedVersion === undefined ? 'required' : 'type',
      });
    }
    if (parsed.form === null || parsed.fields.length > 0 || !isVersion(expectedVersion)) {
      return err({ code: 'validation.failed', fields: parsed.fields });
    }
    const form = parsed.form;
    const { unitOfWork, serviceAreaStore, serviceAreaLock, audit, ids, clock } = this.deps;
    const pre = await this.#steps.preflight(context, async () => {
      const area = await serviceAreaStore.findArea(market, code);
      if (area === null || area.archived) return err({ code: 'service-area.not-found' });
      if (area.version !== expectedVersion) return err({ code: 'conflict.stale' });
      const check = await checkInUnit(this.deps, context, form, area, code);
      if (check.problems.length > 0) {
        return err({ code: 'service-area.postcodes-refused', problems: check.problems });
      }
      const postcodesChanged = !sameList(area.postcodes, check.entries);
      const missing = postcodesChanged ? reasonMissing(check.plan, form.note) : null;
      if (missing !== null) return err(missing);
      const same =
        !postcodesChanged &&
        area.names['en'] === form.name &&
        area.region === form.region &&
        (fleets === null || sameList(area.fleets, fleets));
      return ok({ postcodesChanged, same, version: area.version });
    });
    if (!pre.ok) return pre;
    if (pre.value.same) return ok({ code, version: pre.value.version, changed: false });
    // The outline is read from the file only when the postcodes change.
    const outline = pre.value.postcodesChanged
      ? this.#steps.outlineFor(context, form)
      : ok({ preview: null, entries: [] as readonly string[] });
    if (!outline.ok) return outline;
    return unitOfWork.run<ServiceAreaSaved, ServiceAreaEditFailure>(market, async () => {
      await serviceAreaLock.lock(market, 'exclusive');
      const area = await serviceAreaStore.findArea(market, code);
      if (area === null || area.archived) return err({ code: 'service-area.not-found' });
      if (area.version !== expectedVersion) return err({ code: 'conflict.stale' });
      const check = await checkInUnit(this.deps, context, form, area, code);
      if (check.problems.length > 0) {
        return err({ code: 'service-area.postcodes-refused', problems: check.problems });
      }
      const namesChanged = area.names['en'] !== form.name;
      const regionChanged = area.region !== form.region;
      const postcodesChanged = !sameList(area.postcodes, check.entries);
      const fleetsChanged = fleets !== null && !sameList(area.fleets, fleets);
      if (!namesChanged && !regionChanged && !postcodesChanged && !fleetsChanged) {
        return ok({ code, version: area.version, changed: false });
      }
      // Only a change of postcodes places sellers again (a region only bounds the postcodes).
      const plan = postcodesChanged ? check.plan : { moves: [], unplaced: [], changes: [] };
      const missing = reasonMissing(plan, form.note);
      if (missing !== null) return err(missing);
      const spent = await this.#steps.spend(context);
      if (!spent.ok) return spent;
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      if (namesChanged) {
        before['name'] = area.names['en'] ?? null;
        after['name'] = form.name;
      }
      if (regionChanged) {
        before['region'] = area.region;
        after['region'] = form.region;
      }
      if (postcodesChanged) {
        before['postcodes'] = [...area.postcodes];
        after['postcodes'] = [...check.entries];
      }
      if (fleetsChanged) {
        before['fleets'] = [...area.fleets];
        after['fleets'] = [...fleets];
      }
      const rebuilt =
        postcodesChanged && sameList(check.entries, outline.value.entries)
          ? outlineWrite(outline.value.preview, check.entries)
          : null;
      if (postcodesChanged) after['outline'] = rebuilt !== null;
      if (plan.moves.length > 0) after['sellersMoved'] = plan.moves.length;
      const version = await serviceAreaStore.updateArea(
        market,
        {
          code,
          expectedVersion,
          names: { ...area.names, en: form.name },
          region: form.region,
          postcodes: check.entries,
          outline: rebuilt,
          fleets: fleets ?? area.fleets,
          change: postcodesChanged
            ? 'postcodes'
            : regionChanged
              ? 'region'
              : fleetsChanged
                ? 'fleets'
                : 'names',
          before,
          after,
          by,
          note: form.note,
        },
        { ids, clock },
      );
      if (version === null) return err({ code: 'conflict.stale' });
      const sellersMoved = await moveSellers(this.deps, context, plan, version);
      await audit.record(
        context,
        ServiceAreaEdited.entry(areaTargetId(market, code), {
          before: { version: area.version },
          after: {
            version,
            name: namesChanged,
            region: regionChanged,
            postcodes: postcodesChanged,
            postcodeEntries: check.entries.length,
            outline: rebuilt !== null,
            fleets: fleetsChanged,
            fleetCount: (fleets ?? area.fleets).length,
            sellersMoved,
            stepUpVerifiedAt: spent.value.verifiedAt,
          },
        }),
      );
      return ok({ code, version, changed: true });
    });
  }
}
