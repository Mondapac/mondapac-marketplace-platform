import type { FactoryProvider, InjectionToken } from '@nestjs/common';
import { AUDIT_WRITER } from '../../../platform/audit/audit-writer';
import { STEP_UP_CONSUMER, USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { UNIT_OF_WORK } from '../../../platform/unit-of-work/unit-of-work';
import { PROGRAM_POLICY } from '../application/ports/loyalty-policy';
import { PROGRAM_REPOSITORY } from '../application/ports/program.repository';
import { SHOP_POINTS_GATE } from '../application/ports/shop-points-gate';
import { SHOP_POINTS_REPOSITORY } from '../application/ports/shop-points.repository';
import type { ShopPointsDependencies } from '../application/shop-points-dependencies';
import { SetOwnShopPoints } from '../application/use-cases/set-own-shop-points.use-case';
import { SetShopPointsPrice } from '../application/use-cases/set-shop-points-price.use-case';
import { ViewOwnShopPoints } from '../application/use-cases/view-own-shop-points.use-case';
import { ViewShopPointsPrice } from '../application/use-cases/view-shop-points-price.use-case';

const PORTS: readonly [keyof ShopPointsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['shopPoints', SHOP_POINTS_REPOSITORY],
  ['programs', PROGRAM_REPOSITORY],
  // One object holds every policy of loyalty (`ConfigLoyaltyPolicy`).
  ['policy', PROGRAM_POLICY],
  ['shopGate', SHOP_POINTS_GATE],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
];

/** The use cases of the extra points shops pay for (marketing PR 6.8). */
export const shopPointsProviders: readonly FactoryProvider[] = [
  ViewShopPointsPrice,
  SetShopPointsPrice,
  ViewOwnShopPoints,
  SetOwnShopPoints,
].map((type) => ({
  provide: type,
  inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new type(
      gate,
      Object.fromEntries(
        PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as ShopPointsDependencies,
    ),
}));
