import type { FactoryProvider, InjectionToken, Provider } from '@nestjs/common';
import { AUDIT_WRITER } from '../../../platform/audit/audit-writer';
import { AUTHORISATION_CHECK, USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { OUTBOX_WRITER } from '../../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import {
  SUBJECT_KEY_SERVICE,
  type SubjectKeyService,
} from '../../../platform/subject-keys/subject-key-service';
import { UNIT_OF_WORK } from '../../../platform/unit-of-work/unit-of-work';
import { IDENTITY_FACADE } from '../../identity';
import type { DisputeCaseDependencies } from '../application/dispute-case-flow';
import { ADMIN_NAMES } from '../application/ports/admin-names';
import { COMMISSION_POLICY } from '../application/ports/commission-policy';
import {
  DISPUTE_CASE_SOURCES,
  type DisputeCaseSources,
} from '../application/ports/dispute-case-sources';
import { DISPUTE_CASE_WORK_REPOSITORY } from '../application/ports/dispute-case-work.repository';
import { DISPUTE_TEXT_CIPHER } from '../application/ports/dispute-text-cipher';
import { DISPUTE_REPOSITORY } from '../application/ports/dispute.repository';
import { PAYOUT_HOLD_REPOSITORY } from '../application/ports/payout-hold.repository';
import { AddDisputeNote } from '../application/use-cases/add-dispute-note.use-case';
import { ListDisputeOwnerCandidates } from '../application/use-cases/list-dispute-owner-candidates.use-case';
import { OpenDisputeEvidence } from '../application/use-cases/open-dispute-evidence.use-case';
import { RecordSellerAnswer } from '../application/use-cases/record-seller-answer.use-case';
import { RemindDisputeSeller } from '../application/use-cases/remind-dispute-seller.use-case';
import { SetDisputeOwner } from '../application/use-cases/set-dispute-owner.use-case';
import { ViewDisputeCaseWork } from '../application/use-cases/view-dispute-case-work.use-case';
import { ViewOpenDisputes } from '../application/use-cases/view-open-disputes.use-case';
import { ViewDisputeTotals } from '../application/use-cases/view-dispute-totals.use-case';
import { LateBoundDisputeCaseSources } from './late-bound-dispute-case-sources';
import { SubjectKeyDisputeTextCipher } from './subject-key-dispute-text-cipher';

/** What the use cases take besides the sources, one token each. */
const PORTS: readonly [keyof DisputeCaseDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['disputes', DISPUTE_REPOSITORY],
  ['holds', PAYOUT_HOLD_REPOSITORY],
  ['work', DISPUTE_CASE_WORK_REPOSITORY],
  ['cipher', DISPUTE_TEXT_CIPHER],
  ['identity', IDENTITY_FACADE],
  ['adminNames', ADMIN_NAMES],
  ['authorisation', AUTHORISATION_CHECK],
  ['policy', COMMISSION_POLICY],
  ['outbox', OUTBOX_WRITER],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

type DisputeCaseUseCase = new (gate: UseCaseGate, deps: DisputeCaseDependencies) => unknown;

const provideUseCase = (type: DisputeCaseUseCase): FactoryProvider => ({
  provide: type,
  inject: [USE_CASE_GATE, DISPUTE_CASE_SOURCES, ...PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, sources: DisputeCaseSources, ...values: unknown[]) =>
    new type(gate, {
      ordering: sources.ordering,
      orderMails: sources.orderMails,
      shipping: sources.shipping,
      reveals: sources.reveals,
      ...Object.fromEntries(PORTS.map(([name], index) => [name, values[index]])),
    } as unknown as DisputeCaseDependencies),
});

/** The work on a dispute case and its evidence pack (accounting PR 3.1), for the module of the folder. */
export const disputeCaseProviders: readonly Provider[] = [
  { provide: DISPUTE_CASE_SOURCES, useClass: LateBoundDisputeCaseSources },
  {
    provide: DISPUTE_TEXT_CIPHER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService) => new SubjectKeyDisputeTextCipher(keys),
  },
  ...[
    ViewDisputeTotals,
    ViewOpenDisputes,
    ListDisputeOwnerCandidates,
    ViewDisputeCaseWork,
    SetDisputeOwner,
    AddDisputeNote,
    RecordSellerAnswer,
    RemindDisputeSeller,
    OpenDisputeEvidence,
  ].map((type) => provideUseCase(type)),
];
