import { Logger } from '@nestjs/common';
import type { CallContext, Clock, MarketContext } from '@mondapac/shared-kernel';
import {
  limitsInForce,
  readLimits,
  StoredLimits,
  type LimitRepository,
} from '../../../platform/dated-limits';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  LoyaltyPolicy,
  LoyaltySettings,
  ProgramLimitsPolicy,
  ProgramPolicy,
  ProgramSettings,
  ShopPointsPolicy,
  ShopPointsSettings,
} from '../application/ports/loyalty-policy';
import { POINTS_LIMITS, type PointsLimit } from '../domain/points-limits';
import type { ConfigLoyaltyPolicy } from './config-loyalty-policy';

/** The changes of the points limits, in loyalty's own two tables. */
export const pointsLimitRepository = (prisma: PrismaService): LimitRepository<PointsLimit> =>
  new StoredLimits(
    (market) => ({
      versions: prisma.tx(market).loyaltyLimitVersion,
      locks: prisma.tx(market).loyaltyLimitLock,
    }),
    POINTS_LIMITS,
  );

/** The starting value of a limit, from the `loyalty` section of the Market file. */
export function pointsLimitOfFile(
  markets: MarketRegistry,
  { marketId }: MarketContext,
  setting: PointsLimit,
): bigint | null {
  const file = markets.get(marketId).loyalty;
  const amounts: Record<PointsLimit, number | undefined> = {
    'max-reward': file?.maxRewardMinor,
    'max-return': file?.maxReturnBps,
    'min-delivery-points': file?.minDeliveryPoints,
    'min-plan-month-points': file?.minPlanMonthPoints,
    // Absent: nobody corrects points in this Market, which no limit switches on.
    'correction-buyer-month': file?.corrections?.buyerMonthPoints,
    'correction-staff-month': file?.corrections?.staffMonthPoints,
    'correction-max': file?.corrections?.maxPoints,
  };
  const amount = amounts[setting];
  return amount === undefined ? null : BigInt(amount);
}

/** The policies of loyalty with the limits an admin set in place of the Market file's. */
export class StoredLoyaltyPolicy
  implements LoyaltyPolicy, ProgramPolicy, ProgramLimitsPolicy, ShopPointsPolicy
{
  readonly #logger = new Logger('StoredLoyaltyPolicy');

  constructor(
    private readonly markets: MarketRegistry,
    private readonly file: ConfigLoyaltyPolicy,
    private readonly repository: LimitRepository<PointsLimit>,
    private readonly unitOfWork: UnitOfWork,
    private readonly clock: Clock,
  ) {}

  taxConfirmed(context: CallContext): Promise<boolean> {
    return this.file.taxConfirmed(context);
  }

  settings(market: MarketContext): LoyaltySettings {
    return this.file.settings(market);
  }

  program(market: MarketContext): ProgramSettings | null {
    return this.file.program(market);
  }

  shopPoints(market: MarketContext): ShopPointsSettings | null {
    return this.file.shopPoints(market);
  }

  inForce(market: MarketContext): Promise<ProgramSettings | null> {
    return this.#read(market, () =>
      readLimits({ ...this.#limits, unitOfWork: this.unitOfWork, clock: this.clock }, market),
    );
  }

  inForceInUnit(market: MarketContext): Promise<ProgramSettings | null> {
    return this.#read(market, () => limitsInForce(this.#limits, market, this.clock.now()));
  }

  get #limits() {
    return {
      repository: this.repository,
      definitions: POINTS_LIMITS,
      fileAmount: (of: MarketContext, setting: PointsLimit) =>
        pointsLimitOfFile(this.markets, of, setting),
    };
  }

  async #read(
    market: MarketContext,
    amountsOf: () => Promise<ReadonlyMap<PointsLimit, bigint>>,
  ): Promise<ProgramSettings | null> {
    const file = this.program(market);
    if (file === null) return null;
    try {
      return withLimits(file, await amountsOf());
    } catch (error) {
      this.#logger.error({
        msg: 'loyalty.limits-unreadable',
        marketId: market.marketId,
        // The name only: a message can hold values, and whoever catches the error reduces it.
        error: error instanceof Error ? error.name : 'unknown',
      });
      throw error;
    }
  }
}

/** The settings of the file with the amounts in force in place of the file's. */
function withLimits(
  file: ProgramSettings,
  amounts: ReadonlyMap<PointsLimit, bigint>,
): ProgramSettings {
  const amountOf = (setting: PointsLimit): bigint => {
    const amount = amounts.get(setting);
    // Asked only for a part of the settings that the file has, and then its limits are there too.
    if (amount === undefined) throw new Error(`loyalty.limit-missing: ${setting}`);
    return amount;
  };
  const numberOf = (setting: PointsLimit) => Number(amountOf(setting));
  return {
    ...file,
    maxRewardMinor: amountOf('max-reward'),
    maxReturnBps: numberOf('max-return'),
    minDeliveryPoints: numberOf('min-delivery-points'),
    minPlanMonthPoints: numberOf('min-plan-month-points'),
    corrections: file.corrections && {
      buyerMonthPoints: numberOf('correction-buyer-month'),
      staffMonthPoints: numberOf('correction-staff-month'),
      maxPoints: numberOf('correction-max'),
    },
  };
}
