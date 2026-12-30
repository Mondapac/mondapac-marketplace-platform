import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { IdentityModule } from '../identity';
import { SellersModule } from '../sellers';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import type { AdviserDependencies } from './application/adviser-answer-flow';
import {
  ADVISER_ANSWER_REPOSITORY,
  type AdviserAnswerRepository,
  ADVISER_LETTER_INTAKE,
  ADVISER_LETTER_REPOSITORY,
  ADVISER_LETTER_VAULT,
  ADVISER_POLICY,
} from './application/ports/adviser-answers';
import { CreateAdviserAnswer } from './application/use-cases/create-adviser-answer.use-case';
import { DiscardAdviserAnswer } from './application/use-cases/discard-adviser-answer.use-case';
import { DownloadAdviserLetter } from './application/use-cases/download-adviser-letter.use-case';
import { ListAdviserAnswers } from './application/use-cases/list-adviser-answers.use-case';
import { PurgeAdviserLetters } from './application/use-cases/purge-adviser-letters.use-case';
import { ReadOpenTopics } from './application/use-cases/read-open-topics.use-case';
import { ReadOpenTopicsForSystem } from './application/use-cases/read-open-topics-for-system.use-case';
import { RecordAdviserAnswer } from './application/use-cases/record-adviser-answer.use-case';
import { UploadAdviserLetter } from './application/use-cases/upload-adviser-letter.use-case';
import { WithdrawAdviserAnswer } from './application/use-cases/withdraw-adviser-answer.use-case';
import { LEGAL_TOPIC_GATE_SOURCE } from '../../platform/market-config/legal-topics';
import { ADVISER_TOPICS_FACADE } from './contracts/adviser-topics.contract';
import { AdviserLegalTopics } from './application/adviser-legal-topics';
import { AdminAdviserAnswersController } from './presentation/adviser-answers.controller';
import { AdviserTopicsFacadeImplementation } from './presentation/adviser-topics.facade';
import { purgeAdviserLettersJob } from './presentation/jobs/purge-adviser-letters.job';
import { TAX_ADMIN_NAMES } from './application/ports/admin-names';
import { OWN_REGISTRATION_REPOSITORY } from './application/ports/own-registrations';
import { RATE_VERSION_REPOSITORY } from './application/ports/rate-version.repository';
import { SELLER_REGISTRATIONS } from './application/ports/seller-registrations';

import { CreateOwnRegistration } from './application/use-cases/create-own-registration.use-case';
import { DiscardOwnRegistration } from './application/use-cases/discard-own-registration.use-case';
import { ListOwnRegistrations } from './application/use-cases/list-own-registrations.use-case';
import { ReadOwnRegistrations } from './application/use-cases/read-own-registrations.use-case';
import { ReadOwnTaxStatus } from './application/use-cases/read-own-tax-status.use-case';
import { RecordOwnRegistration } from './application/use-cases/record-own-registration.use-case';
import { WithdrawOwnRegistration } from './application/use-cases/withdraw-own-registration.use-case';
import { OWN_TAX_STATUS_FACADE } from './contracts/own-tax-status.contract';
import { AdminOwnRegistrationsController } from './presentation/own-registrations.controller';
import { OwnTaxStatusFacadeImplementation } from './presentation/own-tax-status.facade';
import { COMMISSION_TAX_RULE } from './application/ports/commission-tax-rule';
import { ReadCommissionTaxTerms } from './application/use-cases/read-commission-tax-terms.use-case';
import { COMMISSION_TAX_FACADE } from './contracts/commission-tax.contract';
import { CommissionTaxFacadeImplementation } from './presentation/commission-tax.facade';
import { TAX_POLICY } from './application/ports/tax-policy';
import type { TaxDependencies } from './application/tax-dependencies';
import { CancelRateVersion } from './application/use-cases/cancel-rate-version.use-case';
import { CreateRateVersion } from './application/use-cases/create-rate-version.use-case';
import { DiscardRateVersion } from './application/use-cases/discard-rate-version.use-case';
import { ListRateVersions } from './application/use-cases/list-rate-versions.use-case';
import { ScheduleRateVersion } from './application/use-cases/schedule-rate-version.use-case';
import { TryAmount } from './application/use-cases/try-amount.use-case';
import { UpdateRateVersion } from './application/use-cases/update-rate-version.use-case';
import { CalculateTax } from './application/use-cases/calculate-tax.use-case';
import { CategoryRates } from './application/use-cases/category-rates.use-case';
import { ReverseRefundTax } from './application/use-cases/reverse-refund-tax.use-case';
import { ReverseRefundTaxForSystem } from './application/use-cases/reverse-refund-tax-for-system.use-case';
import { IncludedTaxPreview } from './application/use-cases/included-tax-preview.use-case';
import {
  LateBoundPlacedOrders,
  LateBoundUsualCommission,
  TAX_FACADE,
  TAX_PERMISSIONS,
  TAX_PREVIEW_FACADE,
  TAX_STEP_UP_ACTIONS,
  TAX_PLACED_ORDERS,
  TAX_USUAL_COMMISSION,
} from './contracts';
import { TAX_AUDIT_ACTIONS } from './domain/audit';
import { taxProviders } from './infrastructure/tax-providers';
import { TaxPreviewFacadeImplementation } from './presentation/tax-preview.facade';
import { TaxFacadeImplementation } from './presentation/tax.facade';
import { AdminRateVersionsController } from './presentation/rate-versions.controller';
import { SettingsModule } from '../settings';
import { TAX_SECOND_ADMIN_POLICY } from './application/ports/second-admin-policy';

type UseCaseClass<U, D = TaxDependencies> = new (gate: UseCaseGate, deps: D) => U;

const PORTS: readonly [keyof TaxDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['versions', RATE_VERSION_REPOSITORY],
  ['ownRegistrations', OWN_REGISTRATION_REPOSITORY],
  ['placedOrders', TAX_PLACED_ORDERS],
  ['answers', ADVISER_ANSWER_REPOSITORY],
  ['commissionTaxRule', COMMISSION_TAX_RULE],
  ['policy', TAX_POLICY],
  ['registrations', SELLER_REGISTRATIONS],
  ['adminNames', TAX_ADMIN_NAMES],
  ['secondAdmin', TAX_SECOND_ADMIN_POLICY],
  ['usualCommission', TAX_USUAL_COMMISSION],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** The use cases of the adviser's answers share theirs. */
const ADVISER_PORTS: readonly [keyof AdviserDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['answers', ADVISER_ANSWER_REPOSITORY],
  ['letters', ADVISER_LETTER_REPOSITORY],
  ['letterVault', ADVISER_LETTER_VAULT],
  ['letterIntake', ADVISER_LETTER_INTAKE],
  ['adviserPolicy', ADVISER_POLICY],
  ['policy', TAX_POLICY],
  ['adminNames', TAX_ADMIN_NAMES],
  ['secondAdmin', TAX_SECOND_ADMIN_POLICY],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** Every use case of one group shares one dependency object, built from the same ports. */
function useCaseProvider<U, D>(
  type: UseCaseClass<U, D>,
  ports: readonly [keyof D, InjectionToken][],
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...ports.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(gate, Object.fromEntries(ports.map(([name], index) => [name, values[index]])) as D),
  };
}

/**
 * Tax: how the tax of an order line is worked out. The Market has built-in rates (Market
 * config: a rate per tax category, AU GST 10 % and 0 on GST-free goods), in force until the first rate
 * version an admin schedules starts (ADR-0073 decision 1). A seller's own goods follow the seller's registration, which this module reads through `sellers` (ADR-0073
 * decision 2). `ordering` asks for the tax of a cart through `TAX_FACADE` and freezes the answer on
 * the order (`cart` shows a guest or a customer the tax its prices include through
 * `TAX_PREVIEW_FACADE`, one sum for display), and for the tax a refund reverses (from the frozen
 * values, built behind the Market switch `tax.refundCredit.enabled`, off). Nothing reaches real
 * money until the registered tax agent's written confirmation: an admin records it per topic with the
 * letter (decision 4), and the modules that act on a topic ask `ADVISER_TOPICS_FACADE` whether it is
 * open. Every topic starts closed. Mondapac's own registration is a dated record here too (decision 6),
 * unknown until an admin records it: an order freezes it and `OWN_TAX_STATUS_FACADE` tells the payouts.
 * Once it is registered, an order also freezes the tax on the commission (decision 7), which the seller
 * ledger adds; `COMMISSION_TAX_FACADE` tells a seller's preview.
 */
@Module({
  imports: [IdentityModule, SellersModule, SettingsModule],
  controllers: [
    AdminRateVersionsController,
    AdminAdviserAnswersController,
    AdminOwnRegistrationsController,
  ],
  providers: [
    PersistenceModule.auditWriterFor('tax'),
    registerAuditActions('tax', TAX_AUDIT_ACTIONS),
    registerPermissions('tax', TAX_PERMISSIONS),
    registerStepUpActions('tax', TAX_STEP_UP_ACTIONS),
    ...taxProviders,
    // Bound at start by `CommissionPayoutsUsualCommissionModule`.
    { provide: TAX_USUAL_COMMISSION, useClass: LateBoundUsualCommission },
    // Bound at start by `OrderingPlacedOrdersModule`.
    { provide: TAX_PLACED_ORDERS, useClass: LateBoundPlacedOrders },
    ...[
      CalculateTax,
      CategoryRates,
      IncludedTaxPreview,
      ListRateVersions,
      CreateRateVersion,
      UpdateRateVersion,
      DiscardRateVersion,
      ScheduleRateVersion,
      CancelRateVersion,
      TryAmount,
      ListOwnRegistrations,
      CreateOwnRegistration,
      DiscardOwnRegistration,
      RecordOwnRegistration,
      WithdrawOwnRegistration,
      ReadOwnRegistrations,
      ReadOwnTaxStatus,
      ReadCommissionTaxTerms,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>, PORTS)),
    ...[
      ListAdviserAnswers,
      CreateAdviserAnswer,
      DiscardAdviserAnswer,
      RecordAdviserAnswer,
      WithdrawAdviserAnswer,
      UploadAdviserLetter,
      DownloadAdviserLetter,
      ReadOpenTopics,
      ReadOpenTopicsForSystem,
      PurgeAdviserLetters,
    ].map((type) =>
      useCaseProvider(type as UseCaseClass<unknown, AdviserDependencies>, ADVISER_PORTS),
    ),
    registerJobsFrom('tax', [PurgeAdviserLetters], (purge: PurgeAdviserLetters) => [
      purgeAdviserLettersJob(purge),
    ]),
    {
      provide: ADVISER_TOPICS_FACADE,
      inject: [ReadOpenTopics, ReadOpenTopicsForSystem],
      useFactory: (read: ReadOpenTopics, readForSystem: ReadOpenTopicsForSystem) =>
        new AdviserTopicsFacadeImplementation(read, readForSystem),
    },
    {
      provide: LEGAL_TOPIC_GATE_SOURCE,
      inject: [UNIT_OF_WORK, ADVISER_ANSWER_REPOSITORY],
      useFactory: (unitOfWork: UnitOfWork, answers: AdviserAnswerRepository) =>
        new AdviserLegalTopics({ unitOfWork, answers }),
    },
    {
      provide: OWN_TAX_STATUS_FACADE,
      inject: [ReadOwnTaxStatus, ReadOwnRegistrations],
      useFactory: (read: ReadOwnTaxStatus, all: ReadOwnRegistrations) =>
        new OwnTaxStatusFacadeImplementation(read, all),
    },
    {
      provide: COMMISSION_TAX_FACADE,
      inject: [ReadCommissionTaxTerms],
      useFactory: (terms: ReadCommissionTaxTerms) => new CommissionTaxFacadeImplementation(terms),
    },
    {
      provide: ReverseRefundTax,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new ReverseRefundTax(gate),
    },
    {
      provide: ReverseRefundTaxForSystem,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new ReverseRefundTaxForSystem(gate),
    },
    {
      provide: TAX_FACADE,
      inject: [CalculateTax, ReverseRefundTax, CategoryRates, ReverseRefundTaxForSystem],
      useFactory: (
        calculate: CalculateTax,
        reverse: ReverseRefundTax,
        rates: CategoryRates,
        reverseForSystem: ReverseRefundTaxForSystem,
      ) => new TaxFacadeImplementation(calculate, reverse, rates, reverseForSystem),
    },
    {
      provide: TAX_PREVIEW_FACADE,
      inject: [IncludedTaxPreview],
      useFactory: (preview: IncludedTaxPreview) => new TaxPreviewFacadeImplementation(preview),
    },
  ],
  exports: [
    TAX_FACADE,
    TAX_PREVIEW_FACADE,
    ADVISER_TOPICS_FACADE,
    LEGAL_TOPIC_GATE_SOURCE,
    OWN_TAX_STATUS_FACADE,
    COMMISSION_TAX_FACADE,
    TAX_USUAL_COMMISSION,
    TAX_PLACED_ORDERS,
  ],
})
export class TaxModule {}
