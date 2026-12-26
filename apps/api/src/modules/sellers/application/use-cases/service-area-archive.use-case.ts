import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SERVICE_AREA_MANAGE } from '../../contracts/permissions';
import { ServiceAreaArchived } from '../../domain/audit';
import { AREA_CODE, isVersion, type FieldProblem } from '../service-areas/area-draft';
import { areaTargetId } from '../../../../platform/market-config/area-target-id';
import type {
  ServiceAreaEditInput,
  ServiceAreaSaved,
  ServiceAreaEditFailure,
  ServiceAreaEditorDependencies,
} from '../service-areas/area-editor';
import {
  AreaSaveSteps,
  archivePlanInUnit,
  moveSellers,
  reasonMissing,
} from '../service-areas/area-editor';

/**
 * `sellers.service-area-archive` (ADR-0060 decision 5, phase 3): an admin archives an area. Same
 * rule, step-up and lock. Body: `expectedVersion`, optional `note`. Both switches go off, the
 * postcodes are freed for other areas and the code stays reserved for ever; the area leaves the
 * page and the map. Its sellers move to no area (ADR-0060 decision 7, phase 4): their stored code is
 * cleared, each gets an audit row, and archiving an area with sellers needs a reason in `note`
 * (`service-area.reason-required`); sellers whose postcode is not known keep the code. One
 * `archived` history row and one audit row (with the count of moved sellers).
 */
export class ServiceAreaArchiveUseCase extends UseCase<
  ServiceAreaEditInput,
  ServiceAreaSaved,
  ServiceAreaEditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.service-area-archive',
    rule: { kind: 'permissions', allOf: [SELLERS_SERVICE_AREA_MANAGE.key] },
  };

  readonly #steps: AreaSaveSteps;

  constructor(
    gate: UseCaseGate,
    private readonly deps: ServiceAreaEditorDependencies,
  ) {
    super(gate);
    this.#steps = new AreaSaveSteps(deps, 'sellers.service-area-archive');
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
    const body = input.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return err({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] });
    }
    const fields: FieldProblem[] = [];
    for (const key of Object.keys(body).sort()) {
      if (key !== 'expectedVersion' && key !== 'note') {
        fields.push({ path: key.slice(0, 64), code: 'unknown-field' });
      }
    }
    const { expectedVersion, note } = body as Record<string, unknown>;
    if (!isVersion(expectedVersion)) {
      fields.push({
        path: 'expectedVersion',
        code: expectedVersion === undefined ? 'required' : 'type',
      });
    }
    let cleanNote: string | null = null;
    if (note !== undefined && note !== null) {
      if (typeof note !== 'string') fields.push({ path: 'note', code: 'type' });
      else if (note.trim().length > 500) fields.push({ path: 'note', code: 'too-long' });
      else if (note.trim().length > 0) cleanNote = note.trim();
    }
    if (fields.length > 0 || !isVersion(expectedVersion)) {
      return err({ code: 'validation.failed', fields });
    }
    const { unitOfWork, serviceAreaStore, serviceAreaLock, audit, ids, clock } = this.deps;
    return unitOfWork.run<ServiceAreaSaved, ServiceAreaEditFailure>(market, async () => {
      await serviceAreaLock.lock(market, 'exclusive');
      const area = await serviceAreaStore.findArea(market, code);
      if (area === null || area.archived) return err({ code: 'service-area.not-found' });
      if (area.version !== expectedVersion) return err({ code: 'conflict.stale' });
      const plan = await archivePlanInUnit(this.deps, context, code);
      const missing = reasonMissing(plan, cleanNote);
      if (missing !== null) return err(missing);
      const spent = await this.#steps.spend(context);
      if (!spent.ok) return spent;
      const version = await serviceAreaStore.archiveArea(
        market,
        { code, expectedVersion, by, note: cleanNote },
        { ids, clock },
      );
      if (version === null) return err({ code: 'conflict.stale' });
      const sellersMoved = await moveSellers(this.deps, context, plan, version);
      await audit.record(
        context,
        ServiceAreaArchived.entry(areaTargetId(market, code), {
          before: {
            version: area.version,
            sellerOnboarding: area.sellerOnboardingEnabled,
            delivery: area.deliveryEnabled,
            postcodeEntries: area.postcodes.length,
          },
          after: { version, sellersMoved, stepUpVerifiedAt: spent.value.verifiedAt },
        }),
      );
      return ok({ code, version, changed: true });
    });
  }
}
