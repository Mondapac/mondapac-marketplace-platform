import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  postcodeEntryText,
  storableEntries,
} from '../../../../platform/market-config/postcode-entry';
import type {
  ServiceAreaSeeds,
  ServiceAreaStore,
  StoredServiceArea,
  MarketServiceAreaSeed,
} from '../../../../platform/market-config/service-area-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { ServiceAreaSeeded } from '../../domain/audit';
import type { ServiceAreaSetLock } from '../ports/service-area-set-lock';
import { areaTargetId } from '../service-areas/area-target-id';

export interface SeedServiceAreasResult {
  /** Areas this run inserted; 0 when the Market's store already had areas. */
  readonly seeded: number;
  /**
   * Configured areas that differ from the store (missing, other postcodes, names, region or
   * switches) when the store already had areas: logged, never written (ADR-0060 decision 1).
   */
  readonly differences: number;
}

export type SeedServiceAreasFailure = { readonly code: 'access.denied' };

export interface SeedServiceAreasDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly serviceAreaStore: ServiceAreaStore;
  readonly serviceAreaSeeds: ServiceAreaSeeds;
  readonly serviceAreaLock: ServiceAreaSetLock;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** Whether the stored area still says what configuration says (names, region, switches, postcodes). */
function sameAsSeed(stored: StoredServiceArea, seed: MarketServiceAreaSeed['areas'][number]) {
  const names = (value: Readonly<Record<string, string>>): string =>
    JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
  return (
    names(stored.names) === names(seed.names) &&
    stored.region === seed.region &&
    stored.sellerOnboardingEnabled === seed.sellerOnboardingEnabled &&
    stored.deliveryEnabled === seed.deliveryEnabled &&
    JSON.stringify(stored.postcodes) ===
      JSON.stringify(storableEntries(seed.postcodes).map(postcodeEntryText))
  );
}

/**
 * `sellers.seed-service-areas` (ADR-0060 decision 1): fills the Market's ServiceArea store once from
 * `config/service-areas/` and `config/service-area-boundaries/`. Rule `system`, run per hosted
 * Market at worker start and then daily, like the settings seed of ADR-0026 decision 4. In one unit
 * under the Market's exclusive area-set lock: a store with no area gets every configured area as
 * version 1 with its postcode entries, its outline and a `seeded` history row, and one audit row
 * per area; a store that has areas is never written, and the configured areas that differ from it
 * are counted and logged (codes only). A read error throws, so it is never taken for "no areas".
 * Safe to run twice and concurrently (the lock, then ON CONFLICT DO NOTHING).
 */
export class SeedServiceAreas extends UseCase<
  Record<string, never>,
  SeedServiceAreasResult,
  SeedServiceAreasFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.seed-service-areas',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SeedServiceAreas');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeedServiceAreasDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SeedServiceAreasResult, SeedServiceAreasFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, serviceAreaStore, serviceAreaSeeds, serviceAreaLock, audit, ids, clock } =
      this.deps;
    const seed = serviceAreaSeeds.of(market.marketId);
    if (seed === null) return ok({ seeded: 0, differences: 0 });
    const differing: string[] = [];
    const result = await unitOfWork.run<SeedServiceAreasResult, never>(market, async () => {
      await serviceAreaLock.lock(market, 'exclusive');
      if ((await serviceAreaStore.countAreas(market)) > 0) {
        const stored = await serviceAreaStore.listAreas(market);
        for (const area of seed.areas) {
          const found = stored.find((entry) => entry.code === area.code);
          if (found === undefined || !sameAsSeed(found, area)) differing.push(area.code);
        }
        return ok({ seeded: 0, differences: differing.length });
      }
      let seeded = 0;
      for (const area of seed.areas) {
        const outline = seed.outlines.find((entry) => entry.code === area.code) ?? null;
        if (!(await serviceAreaStore.insertSeeded(market, { area, outline }, { ids, clock }))) {
          continue;
        }
        await audit.record(
          context,
          ServiceAreaSeeded.entry(areaTargetId(market, area.code), {
            after: {
              postcodeEntries: storableEntries(area.postcodes).length,
              outline: outline !== null,
            },
          }),
        );
        seeded += 1;
      }
      return ok({ seeded, differences: 0 });
    });
    if (!result.ok) return result;
    this.#logger.log({
      msg: 'sellers.seed-service-areas',
      ...result.value,
      ...(differing.length > 0 ? { differingAreas: differing } : {}),
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(result.value);
  }
}
