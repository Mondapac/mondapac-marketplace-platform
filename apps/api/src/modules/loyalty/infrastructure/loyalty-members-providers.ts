import type { FactoryProvider, InjectionToken, Provider } from '@nestjs/common';
import { AUDIT_WRITER } from '../../../platform/audit/audit-writer';
import { STEP_UP_CONSUMER, USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import {
  createSystemChangeRegistrar,
  SYSTEM_ACTION_PROPOSER,
} from '../../../platform/change-review/change-review';
import { CLOCK } from '../../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { SHEET_WRITER } from '../../../platform/list-export';
import { UNIT_OF_WORK } from '../../../platform/unit-of-work/unit-of-work';
import { registerLists } from '../../lists';
import { CorrectionApplier } from '../application/correction-applier';
import { CORRECTION_REVIEW_AREA, CORRECTION_SUBJECT_KIND } from '../application/correction-flow';
import { LOYALTY_LISTS } from '../application/member-list-definition';
import type { MembersDependencies } from '../application/members-dependencies';
import { CORRECTIONS_REPOSITORY } from '../application/ports/corrections.repository';
import { PROGRAM_POLICY } from '../application/ports/loyalty-policy';
import { MEMBER_PEERS } from '../application/ports/member-peers';
import { MEMBER_POINTS_READER } from '../application/ports/member-points.reader';
import { POINTS_REPOSITORY } from '../application/ports/points.repository';
import { PROGRAM_PEERS } from '../application/ports/program-peers';
import { PROGRAM_REPOSITORY } from '../application/ports/program.repository';
import { REDEMPTION_REPOSITORY } from '../application/ports/redemption.repository';
import { CorrectPoints } from '../application/use-cases/correct-points.use-case';
import { ExportPointsMembers } from '../application/use-cases/export-points-members.use-case';
import { ListCustomersWithPoints } from '../application/use-cases/list-customers-with-points.use-case';
import { ListPointsMembers } from '../application/use-cases/list-points-members.use-case';
import { PointsCorrectProbe } from '../application/use-cases/points-correct-probe.use-case';
import { ReadCustomerPoints } from '../application/use-cases/read-customer-points.use-case';
import { SetLiabilityAlert } from '../application/use-cases/set-liability-alert.use-case';
import { ViewPointsFigures } from '../application/use-cases/view-points-figures.use-case';
import { ViewPointsLiability } from '../application/use-cases/view-points-liability.use-case';
import { ViewPointsMember } from '../application/use-cases/view-points-member.use-case';
import {
  LOYALTY_MEMBERS_FACADE,
  LOYALTY_REPORT_FACADE,
  type LoyaltyMembersFacade,
  type LoyaltyReportFacade,
} from '../contracts';
import { LOYALTY_MEMBER_VIEW, LOYALTY_POINTS_CORRECT } from '../contracts/permissions';

const PORTS: readonly [keyof MembersDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['programs', PROGRAM_REPOSITORY],
  ['redemptions', REDEMPTION_REPOSITORY],
  ['points', POINTS_REPOSITORY],
  ['members', MEMBER_POINTS_READER],
  ['corrections', CORRECTIONS_REPOSITORY],
  ['peers', PROGRAM_PEERS],
  ['people', MEMBER_PEERS],
  ['policy', PROGRAM_POLICY],
  ['proposer', SYSTEM_ACTION_PROPOSER],
  ['sheetWriter', SHEET_WRITER],
  ['mayCorrect', PointsCorrectProbe],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];
const TOKENS = PORTS.map(([, token]) => token);
const portsOf = (values: readonly unknown[]) =>
  Object.fromEntries(
    PORTS.map(([name], index) => [name, values[index]]),
  ) as unknown as MembersDependencies;

const APPLIER = Symbol('LOYALTY_APPLIER:points-correction');

/** The members of the points program, their corrections and the report (marketing PR 6.6). */
export const loyaltyMembersProviders: readonly Provider[] = [
  {
    provide: PointsCorrectProbe,
    inject: [USE_CASE_GATE],
    useFactory: (gate: UseCaseGate) => new PointsCorrectProbe(gate),
  },
  ...[
    ListPointsMembers,
    ExportPointsMembers,
    ViewPointsMember,
    CorrectPoints,
    ViewPointsLiability,
    ViewPointsFigures,
    SetLiabilityAlert,
    ReadCustomerPoints,
    ListCustomersWithPoints,
  ].map((type): FactoryProvider => ({
    provide: type,
    inject: [USE_CASE_GATE, ...TOKENS],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) => new type(gate, portsOf(values)),
  })),
  registerLists('loyalty', LOYALTY_LISTS),
  // A correction over a limit waits for a second admin (System requests).
  {
    provide: APPLIER,
    inject: TOKENS,
    useFactory: (...values: unknown[]) => new CorrectionApplier(portsOf(values)),
  },
  createSystemChangeRegistrar('loyalty').applier(
    CORRECTION_SUBJECT_KIND,
    CORRECTION_REVIEW_AREA,
    [LOYALTY_MEMBER_VIEW.key, LOYALTY_POINTS_CORRECT.key],
    APPLIER,
  ),
  {
    provide: LOYALTY_MEMBERS_FACADE,
    inject: [ReadCustomerPoints, ListCustomersWithPoints],
    useFactory: (
      points: ReadCustomerPoints,
      holders: ListCustomersWithPoints,
    ): LoyaltyMembersFacade => ({
      adminCustomerPoints: (context, accountIds) => points.execute(context, { accountIds }),
      adminCustomersWithPoints: (context, limit) => holders.execute(context, { limit }),
    }),
  },
  {
    provide: LOYALTY_REPORT_FACADE,
    inject: [ViewPointsFigures],
    useFactory: (figures: ViewPointsFigures): LoyaltyReportFacade => ({
      pointsFigures: (context, window) => figures.execute(context, window),
    }),
  },
];
