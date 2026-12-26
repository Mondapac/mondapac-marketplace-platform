import type { FactoryProvider, InjectionToken, Provider } from '@nestjs/common';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { UNIT_OF_WORK } from '../../../platform/unit-of-work/unit-of-work';
import type { EndPointsDependencies } from '../application/end-points-flow';
import { PROGRAM_POLICY } from '../application/ports/loyalty-policy';
import { POINTS_REPOSITORY } from '../application/ports/points.repository';
import { PROGRAM_REPOSITORY } from '../application/ports/program.repository';
import { REDEMPTION_REPOSITORY } from '../application/ports/redemption.repository';
import { EndUnusedPoints } from '../application/use-cases/end-unused-points.use-case';
import { ListEndingPoints } from '../application/use-cases/list-ending-points.use-case';
import { ReadEndingPoints } from '../application/use-cases/read-ending-points.use-case';
import { LOYALTY_ENDING_FACADE, type LoyaltyEndingFacade } from '../contracts';

const PORTS: readonly [keyof EndPointsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['points', POINTS_REPOSITORY],
  ['programs', PROGRAM_REPOSITORY],
  ['redemptions', REDEMPTION_REPOSITORY],
  ['policy', PROGRAM_POLICY],
  ['clock', CLOCK],
];

/** The end of unused points, and what the reminders ask about it (marketing PR 6.7). */
export const pointsEndProviders: readonly Provider[] = [
  ...[EndUnusedPoints, ListEndingPoints, ReadEndingPoints].map((type): FactoryProvider => ({
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as EndPointsDependencies,
      ),
  })),
  {
    provide: LOYALTY_ENDING_FACADE,
    inject: [ListEndingPoints, ReadEndingPoints],
    useFactory: (list: ListEndingPoints, read: ReadEndingPoints): LoyaltyEndingFacade => ({
      endingSoon: (context, page) => list.execute(context, page),
      endingOf: (context, accountId) => read.execute(context, { accountId }),
    }),
  },
];
