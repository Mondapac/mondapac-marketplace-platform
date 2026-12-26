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
import { ServiceAreaFleetsSeeded, ServiceAreaSeeded } from '../../domain/audit';
import type { ServiceAreaSetLock } from '../ports/service-area-set-lock';
import { areaTargetId } from '../../../../platform/market-config/area-target-id';

export interface SeedServiceAreasResult {
  /** Areas this run inserted; 0 when the Market's store already had areas. */
  readonly seeded: number;
  /**
   * Configured areas that differ from the store (missing, other postcodes, names, region or
   * switches) when the store already had areas: logged, never written (ADR-0060 decision 1).
   */
  readonly differences: number;
  /**
   * Areas whose fleets this run seeded from the fleets' lists in config/markets (phase 5): only
   * on the Market's first run after phase 5, whether or not the areas were seeded with it.
   */
  readonly fleetAreas: number;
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
 *
 * Phase 5: in the same unit, the fleets that serve each area are seeded once per Market from the
 * fleets' `serviceAreas` lists in config/markets, for the areas the store holds and that are not
 * archived, with one audit row per area that got a fleet. A Market seeded before (a seed row) is
 * never written again, so an admin's later choice stands even when it is "no fleet".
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
    if (seed === null) return ok({ seeded: 0, differences: 0, fleetAreas: 0 });
    const differing: string[] = [];
    const result = await unitOfWork.run<SeedServiceAreasResult, never>(market, async () => {
      await serviceAreaLock.lock(market, 'exclusive');
      if ((await serviceAreaStore.countAreas(market)) > 0) {
        const stored = await serviceAreaStore.listAreas(market);
        for (const area of seed.areas) {
          const found = stored.find((entry) => entry.code === area.code);
          if (found === undefined || !sameAsSeed(found, area)) differing.push(area.code);
        }
        const fleetAreas = await this.seedFleets(context, seed.fleets);
        return ok({ seeded: 0, differences: differing.length, fleetAreas });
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
      const fleetAreas = await this.seedFleets(context, seed.fleets);
      return ok({ seeded, differences: 0, fleetAreas });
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

  /** The fleets of each area, once per Market, in the caller's unit under its lock. */
  private async seedFleets(
    context: CallContext,
    fleets: ReadonlyMap<string, readonly string[]>,
  ): Promise<number> {
    const { market } = context;
    const { serviceAreaStore, audit, clock } = this.deps;
    if (!(await serviceAreaStore.seedFleets(market, fleets, { clock }))) return 0;
    let areas = 0;
    for (const area of await serviceAreaStore.listAreas(market)) {
      if (area.archived || area.fleets.length === 0) continue;
      await audit.record(
        context,
        ServiceAreaFleetsSeeded.entry(areaTargetId(market, area.code), {
          after: { fleetCount: area.fleets.length },
        }),
      );
      areas += 1;
    }
    return areas;
  }
}
