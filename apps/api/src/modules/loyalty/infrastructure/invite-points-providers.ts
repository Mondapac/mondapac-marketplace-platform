import type { FactoryProvider, InjectionToken, Provider } from '@nestjs/common';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { UNIT_OF_WORK } from '../../../platform/unit-of-work/unit-of-work';
import type { InvitePointsDependencies } from '../application/invite-points-flow';
import { PROGRAM_POLICY } from '../application/ports/loyalty-policy';
import { PROGRAM_REPOSITORY } from '../application/ports/program.repository';
import { ReadInvitePoints } from '../application/use-cases/read-invite-points.use-case';
import { ViewInvitePoints } from '../application/use-cases/view-invite-points.use-case';
import { LOYALTY_INVITES_FACADE, type LoyaltyInvitesFacade } from '../contracts';

const PORTS: readonly [keyof InvitePointsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['programs', PROGRAM_REPOSITORY],
  ['policy', PROGRAM_POLICY],
  ['clock', CLOCK],
];

/** What promotions asks about points as a reward of an invite (marketing PR 6.7). */
export const invitePointsProviders: readonly Provider[] = [
  ...[ReadInvitePoints, ViewInvitePoints].map((type): FactoryProvider => ({
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as InvitePointsDependencies,
      ),
  })),
  {
    provide: LOYALTY_INVITES_FACADE,
    inject: [ReadInvitePoints, ViewInvitePoints],
    useFactory: (read: ReadInvitePoints, view: ViewInvitePoints): LoyaltyInvitesFacade => ({
      // The two rules are apart because `anonymous` never admits the system.
      pointsNow: (context) =>
        context.actor.kind === 'system' ? read.execute(context, {}) : view.execute(context, {}),
    }),
  },
];
