import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import { AREA_CODE } from '../service-areas/area-draft';
import { fleetOptionsOf, type ServiceAreaFleetOption } from './service-area-switches-view.use-case';
import type {
  ServiceAreaEditFailure,
  ServiceAreaEditorDependencies,
} from '../service-areas/area-editor';

/** One area as the edit form loads it. */
export interface ServiceAreaFormView {
  readonly code: string;
  /** The English name of the store (translations are edited under Edit names). */
  readonly name: string;
  readonly region: string | null;
  readonly postcodes: readonly string[];
  readonly version: number;
  readonly sellerCount: number;
  /** The regions an area may name in this Market, in configuration order. */
  readonly regions: readonly string[];
  /** The city fleets that serve the area now (phase 5), by code. */
  readonly fleets: readonly string[];
  /** The city fleets the area may list, in the form's order. */
  readonly fleetOptions: readonly ServiceAreaFleetOption[];
}

/**
 * `sellers.service-area-read` (ADR-0060 phase 3): one area that is not archived, as the edit form
 * loads it, with the Market's regions. Rule `permissions [sellers.seller.view]`, admin population.
 * One read-only unit; a read error is `access.unavailable`.
 */
export class ServiceAreaRead extends UseCase<
  { readonly code?: unknown },
  ServiceAreaFormView,
  ServiceAreaEditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.service-area-read',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<
      ServiceAreaEditorDependencies,
      'unitOfWork' | 'serviceAreaStore' | 'sellerCounts' | 'serviceAreaRules'
    >,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly code?: unknown },
  ): Promise<Result<ServiceAreaFormView, ServiceAreaEditFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const code = input?.code;
    if (typeof code !== 'string' || !AREA_CODE.test(code)) {
      return err({ code: 'service-area.not-found' });
    }
    const rules = this.deps.serviceAreaRules.rulesOf(market);
    const regions = [...rules.regions.keys()];
    const fleetOptions = fleetOptionsOf(rules.fleets);
    try {
      return await this.deps.unitOfWork.run<ServiceAreaFormView, ServiceAreaEditFailure>(
        market,
        async () => {
          const area = await this.deps.serviceAreaStore.findArea(market, code);
          if (area === null || area.archived) return err({ code: 'service-area.not-found' });
          const sellerCount = (await this.deps.sellerCounts.countsOf(market)).get(code) ?? 0;
          return ok({
            code,
            name: area.names['en'] ?? code,
            region: area.region,
            postcodes: [...area.postcodes],
            version: area.version,
            sellerCount,
            regions,
            fleets: [...area.fleets],
            fleetOptions,
          });
        },
        { readOnly: true },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
