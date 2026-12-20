import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SERVICE_AREA_MANAGE } from '../../contracts/permissions';
import { AREA_CODE } from '../service-areas/area-draft';
import {
  adminOnly,
  archivePlanInUnit,
  type ServiceAreaEditFailure,
  type ServiceAreaEditorDependencies,
} from '../service-areas/area-editor';
import { summaryOf, type SellerMoveSummary } from '../service-areas/seller-moves';

/** The sellers a change moves, as the controllers answer them (they import use cases only). */
export type { SellerMoveSummary };

/** What archiving an area would do to its sellers; nothing is written. */
export interface ServiceAreaArchiveCheckResult {
  readonly code: string;
  readonly version: number;
  readonly sellers: SellerMoveSummary;
}

export type ServiceAreaArchiveCheckDependencies = Pick<
  ServiceAreaEditorDependencies,
  'unitOfWork' | 'serviceAreaStore' | 'areaStamps'
>;

/**
 * `sellers.service-area-archive-check` (ADR-0060 decision 7, phase 4): the archive dialog's list
 * before the admin confirms. Answers the sellers archiving the area moves to no area (and those of
 * the area whose postcode is not known yet, who keep the code), in one read-only unit. Writes
 * nothing. Rule `permissions [sellers.service-area.manage]`, admin population, not in an acting-as
 * session. An unknown or archived area is `service-area.not-found`.
 */
export class ServiceAreaArchiveCheck extends UseCase<
  { readonly code?: unknown },
  ServiceAreaArchiveCheckResult,
  ServiceAreaEditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.service-area-archive-check',
    rule: { kind: 'permissions', allOf: [SELLERS_SERVICE_AREA_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ServiceAreaArchiveCheckDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly code?: unknown },
  ): Promise<Result<ServiceAreaArchiveCheckResult, ServiceAreaEditFailure>> {
    if (adminOnly(context) === null) return err({ code: 'access.denied' });
    const code = input?.code;
    if (typeof code !== 'string' || !AREA_CODE.test(code)) {
      return err({ code: 'service-area.not-found' });
    }
    try {
      return await this.deps.unitOfWork.run<ServiceAreaArchiveCheckResult, ServiceAreaEditFailure>(
        context.market,
        async () => {
          const area = await this.deps.serviceAreaStore.findArea(context.market, code);
          if (area === null || area.archived) return err({ code: 'service-area.not-found' });
          const plan = await archivePlanInUnit(this.deps, context, code);
          return ok({ code, version: area.version, sellers: summaryOf(plan) });
        },
        { readOnly: true },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
