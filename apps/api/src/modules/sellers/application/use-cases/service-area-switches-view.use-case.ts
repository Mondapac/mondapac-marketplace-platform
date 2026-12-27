import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { heldKeys, type PermissionProbe } from '../../../../platform/list-query';
import { parsePostcodeEntries } from '../../../../platform/market-config/postcode-entry';
import type { ServiceAreaStore } from '../../../../platform/market-config/service-area-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_SELLER_VIEW, SELLERS_SERVICE_AREA_MANAGE } from '../../contracts/permissions';
import type { AreaWaitingStore } from '../ports/area-waiting';
import type { AreaSellerCounts } from '../ports/area-seller-counts';
import type { ServiceAreas } from '../ports/seller-market-formats';
import type { ServiceAreaRuleSource } from '../ports/service-area-rules';

/** One area of the Service areas page as the switches show it. */
export interface ServiceAreaSwitchRow {
  readonly code: string;
  readonly region: string | null;
  readonly sellerOnboardingEnabled: boolean;
  readonly deliveryEnabled: boolean;
  /** The version a switch change sends back as `expectedVersion`. */
  readonly version: number;
  /** The postcode entries in their list order ("4000-4179", "4205"). */
  readonly postcodes: readonly string[];
  /** How many postcodes the entries cover (a range counts every number in it). */
  readonly postcodeCount: number;
  /** Seller files whose stored area code is this area, drafts included. */
  readonly sellerCount: number;
  /** People on the waiting list whose postcode is in this area now (seller sign-up journey PR 1.4). */
  readonly waitingCount: number;
}

/** People on the waiting list in postcodes that no area lists: where demand is, never who. */
export interface WaitingOutsideAreas {
  readonly count: number;
  /** The postcodes most people wait in, at most {@link WAITING_POSTCODES_SHOWN}. */
  readonly postcodes: readonly { readonly postcode: string; readonly count: number }[];
}
export const WAITING_POSTCODES_SHOWN = 10;

export interface ServiceAreaSwitchesPage {
  /** Whether the caller holds `sellers.service-area.manage` (the switches can be used). */
  readonly canManage: boolean;
  readonly areas: readonly ServiceAreaSwitchRow[];
  /** The regions an area may name in this Market (the area form's Region list). */
  readonly regions: readonly string[];
  readonly waitingOutside: WaitingOutsideAreas;
  /** The city fleets an area may list (the area form's Fleets choices, phase 5). */
  readonly fleets: readonly ServiceAreaFleetOption[];
}

/** A city fleet as the area form offers it (ADR-0060 phase 5). */
export interface ServiceAreaFleetOption {
  readonly code: string;
  readonly name: string;
  /** False when configuration switches the fleet off: shown greyed, not booked while off. */
  readonly enabled: boolean;
}

/** The Market's city fleets as the area form offers them. */
export const fleetOptionsOf = (
  fleets: readonly {
    readonly code: string;
    readonly displayName: string;
    readonly enabled: boolean;
  }[],
): ServiceAreaFleetOption[] =>
  fleets.map((fleet) => ({ code: fleet.code, name: fleet.displayName, enabled: fleet.enabled }));

export type ServiceAreaSwitchesFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface ServiceAreaSwitchesViewDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly serviceAreaStore: ServiceAreaStore;
  readonly sellerCounts: AreaSellerCounts;
  readonly areas: ServiceAreas;
  readonly waiting: AreaWaitingStore;
  /** `sellers.service-area-manage-probe`, asked once per request. */
  readonly manageProbe: PermissionProbe;
  readonly serviceAreaRules: ServiceAreaRuleSource;
}

/** How many postcodes the entries cover: every number of a range, and each exact postcode. */
export function postcodeCountOf(entries: readonly string[]): number {
  const parsed = parsePostcodeEntries(entries);
  let count = parsed.exact.size;
  for (const interval of parsed.intervals) count += interval.high - interval.low + 1;
  return count;
}

/** The waiting people of each area as it is drawn now, and those outside every area. */
export function placeWaiting(
  waiting: ReadonlyMap<string, number>,
  areaOf: (postcode: string) => { readonly code: string } | null,
): { readonly byArea: ReadonlyMap<string, number>; readonly outside: WaitingOutsideAreas } {
  const byArea = new Map<string, number>();
  const outside: { postcode: string; count: number }[] = [];
  for (const [postcode, count] of waiting) {
    const code = areaOf(postcode)?.code;
    if (code === undefined) outside.push({ postcode, count });
    else byArea.set(code, (byArea.get(code) ?? 0) + count);
  }
  outside.sort((a, b) => b.count - a.count || (a.postcode < b.postcode ? -1 : 1));
  return {
    byArea,
    outside: {
      count: outside.reduce((sum, { count }) => sum + count, 0),
      postcodes: outside.slice(0, WAITING_POSTCODES_SHOWN),
    },
  };
}

/**
 * `sellers.service-area-switches-view` (ADR-0060 phase 2): the areas of the Market that are not
 * archived, as the store holds them now, with their version, postcode entries, how many postcodes
 * sellers and waiting people each holds, and whether the caller may switch them. Rule `permissions
 * [sellers.seller.view]`, admin population. One read-only unit; a read error is
 * `access.unavailable`, never an empty list.
 */
export class ServiceAreaSwitchesView extends UseCase<
  unknown,
  ServiceAreaSwitchesPage,
  ServiceAreaSwitchesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.service-area-switches-view',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ServiceAreaSwitchesViewDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<ServiceAreaSwitchesPage, ServiceAreaSwitchesFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const { unitOfWork, serviceAreaStore, sellerCounts, waiting, manageProbe } = this.deps;
    let read;
    let placed;
    try {
      read = await unitOfWork.run(
        market,
        async () => {
          const areas = await serviceAreaStore.listAreas(market);
          const counts = await sellerCounts.countsOf(market);
          return ok({ areas, counts, waiting: await waiting.waitingByPostcode(market) });
        },
        { readOnly: true },
      );
      if (read.ok) placed = placeWaiting(read.value.waiting, await this.deps.areas.lookup(market));
    } catch {
      return err({ code: 'access.unavailable' });
    }
    if (!read.ok || placed === undefined) return err({ code: 'access.unavailable' });
    const held = await heldKeys(context, { [SELLERS_SERVICE_AREA_MANAGE.key]: manageProbe });
    const { areas, counts } = read.value;
    const { byArea, outside } = placed;
    return ok({
      waitingOutside: outside,
      canManage: held.has(SELLERS_SERVICE_AREA_MANAGE.key),
      regions: [...this.deps.serviceAreaRules.rulesOf(market).regions.keys()],
      fleets: fleetOptionsOf(this.deps.serviceAreaRules.rulesOf(market).fleets),
      areas: areas
        .filter((area) => !area.archived)
        .map((area) => ({
          code: area.code,
          region: area.region,
          sellerOnboardingEnabled: area.sellerOnboardingEnabled,
          deliveryEnabled: area.deliveryEnabled,
          version: area.version,
          postcodes: [...area.postcodes],
          postcodeCount: postcodeCountOf(area.postcodes),
          sellerCount: counts.get(area.code) ?? 0,
          waitingCount: byArea.get(area.code) ?? 0,
        })),
    });
  }
}
