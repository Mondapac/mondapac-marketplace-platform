import type { FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import { AUDIT_WRITER, type AuditWriter } from '../../../platform/audit/audit-writer';
import {
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type StepUpProofConsumer,
  type UseCaseGate,
} from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { pointsLimitEntry } from '../application/points-limit-audit';
import {
  POINTS_LIMIT_ADMIN,
  type PointsLimitDependencies,
} from '../application/ports/points-limit-admin';
import { PROGRAM_PEERS, type ProgramPeers } from '../application/ports/program-peers';
import { ApprovePointsLimit } from '../application/use-cases/approve-points-limit.use-case';
import { CancelPointsLimit } from '../application/use-cases/cancel-points-limit.use-case';
import { ChangePointsLimit } from '../application/use-cases/change-points-limit.use-case';
import { ViewPointsLimitHistory } from '../application/use-cases/view-points-limit-history.use-case';
import { ViewPointsLimits } from '../application/use-cases/view-points-limits.use-case';
import { LOYALTY_LIMIT_STEP_UPS } from '../contracts/step-up';
import { POINTS_LIMITS, pointsLimitConflict } from '../domain/points-limits';
import { pointsLimitOfFile, pointsLimitRepository } from './stored-loyalty-policy';

/** The limits of the points program as an admin reads and changes them. */
export const pointsLimitProviders: readonly FactoryProvider[] = [
  {
    provide: POINTS_LIMIT_ADMIN,
    inject: [
      MarketRegistry,
      PrismaService,
      UNIT_OF_WORK,
      CLOCK,
      ID_GENERATOR,
      STEP_UP_CONSUMER,
      AUDIT_WRITER,
      PROGRAM_PEERS,
    ],
    useFactory: (
      markets: MarketRegistry,
      prisma: PrismaService,
      unitOfWork: UnitOfWork,
      clock: Clock,
      ids: IdGenerator,
      stepUp: StepUpProofConsumer,
      audit: AuditWriter,
      peers: ProgramPeers,
    ): PointsLimitDependencies => {
      const currency = (market: MarketContext) => markets.get(market.marketId).defaultCurrency;
      return {
        unitOfWork,
        clock,
        ids,
        stepUp,
        repository: pointsLimitRepository(prisma),
        definitions: POINTS_LIMITS,
        fileAmount: (market, setting) => pointsLimitOfFile(markets, market, setting),
        currency,
        stepUpActions: LOYALTY_LIMIT_STEP_UPS,
        record: (context, decision) =>
          audit.record(context, pointsLimitEntry(decision, currency(context.market))),
        namesOf: (context, accountIds) => peers.adminNames(context, accountIds),
        settledAdmins: (context) => peers.settledAdmins(context),
        conflictOf: pointsLimitConflict,
      };
    },
  },
  ...[
    ViewPointsLimits,
    ViewPointsLimitHistory,
    ChangePointsLimit,
    ApprovePointsLimit,
    CancelPointsLimit,
  ].map((type): FactoryProvider => ({
    provide: type,
    inject: [USE_CASE_GATE, POINTS_LIMIT_ADMIN],
    useFactory: (gate: UseCaseGate, deps: PointsLimitDependencies) => new type(gate, deps),
  })),
];
