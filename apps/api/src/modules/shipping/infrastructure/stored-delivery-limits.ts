import type { Clock, MarketContext } from '@mondapac/shared-kernel';
import { readLimits, StoredLimits, type LimitRepository } from '../../../platform/dated-limits';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { DeliveryLimits, DeliveryLimitsInForce } from '../application/ports/delivery-limits';
import {
  DELIVERY_LIMITS,
  FLEET_LIMITS,
  type DeliveryLimit,
  type LimitedFleet,
} from '../domain/delivery-limits';

/** The changes of the delivery limits, in shipping's own two tables. */
export const deliveryLimitRepository = (prisma: PrismaService): LimitRepository<DeliveryLimit> =>
  new StoredLimits(
    (market) => ({
      versions: prisma.tx(market).shippingLimitVersion,
      locks: prisma.tx(market).shippingLimitLock,
    }),
    DELIVERY_LIMITS,
  );

/** The starting value of a limit, from the `shipping` section of the Market file. */
export function deliveryLimitOfFile(
  markets: MarketRegistry,
  { marketId }: MarketContext,
  setting: DeliveryLimit,
): bigint | null {
  const shipping = markets.get(marketId).shipping;
  const bounds = shipping?.realTimeCarrier?.quoteBounds;
  const highestOrder: Record<LimitedFleet, number | undefined> = {
    uber_direct: shipping?.uberDirect?.limits.maxOrderValueMinor,
    zoom2u: shipping?.zoom2u?.limits.maxOrderValueMinor,
    doordash_drive: shipping?.doordashDrive?.limits.maxOrderValueMinor,
    auspost: shipping?.auspost?.limits.maxOrderValueMinor,
  };
  const fleet = FLEET_LIMITS.find(([, name]) => name === setting)?.[0];
  const amount =
    fleet !== undefined
      ? highestOrder[fleet]
      : setting === 'fallback-cap'
        ? shipping && (shipping.fleetFallbackAbsorbCapMinor ?? 0)
        : setting === 'quote-min'
          ? bounds?.minMinor
          : bounds?.maxMinor;
  return amount === undefined ? null : BigInt(amount);
}

/** {@link DeliveryLimits} on the stored changes and the Market file. */
export class StoredDeliveryLimits implements DeliveryLimits {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly repository: LimitRepository<DeliveryLimit>,
    private readonly unitOfWork: UnitOfWork,
    private readonly clock: Clock,
  ) {}

  async inForce(market: MarketContext): Promise<DeliveryLimitsInForce> {
    const amounts = await readLimits(
      {
        repository: this.repository,
        definitions: DELIVERY_LIMITS,
        fileAmount: (of, setting) => deliveryLimitOfFile(this.markets, of, setting),
        unitOfWork: this.unitOfWork,
        clock: this.clock,
      },
      market,
    );
    const lowest = amounts.get('quote-min');
    const highest = amounts.get('quote-max');
    return {
      fallbackCapMinor: Number(amounts.get('fallback-cap') ?? 0n),
      quoteBounds:
        lowest === undefined || highest === undefined
          ? null
          : { minMinor: Number(lowest), maxMinor: Number(highest) },
      maxOrderValueMinor: new Map(
        FLEET_LIMITS.flatMap(([fleet, setting]): [LimitedFleet, bigint][] => {
          const amount = amounts.get(setting);
          return amount === undefined ? [] : [[fleet, amount]];
        }),
      ),
    };
  }
}
