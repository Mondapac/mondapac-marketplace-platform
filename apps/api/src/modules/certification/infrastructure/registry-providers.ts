import type { FactoryProvider, Provider } from '@nestjs/common';
import type { Clock, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import { AUDIT_WRITER, type AuditWriter } from '../../../platform/audit/audit-writer';
import {
  AUTHORISATION_CHECK,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type AuthorisationCheck,
  type StepUpProofConsumer,
  type UseCaseGate,
} from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { OUTBOX_WRITER, type OutboxWriter } from '../../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { MAIL_TRANSPORT, type MailTransport } from '../../../platform/mail/mail-transport';
import { MAIL_TEXTS, type MailTextsReader } from '../../../platform/mail/texts/mail-texts-in-force';
import { MARKET_LOCALES, type MarketLocales } from '../../../platform/languages/market-locales';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  SUBJECT_KEY_SERVICE,
  type SubjectKeyService,
} from '../../../platform/subject-keys/subject-key-service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { SYSTEM_REQUEST_RECORDER, type SystemRequestRecorder } from '../../system-requests';
import {
  SELLER_OWNER_CONTACT,
  type SellerOwnerContact,
} from '../application/ports/decision-mail.ports';
import {
  CATALOG_REFERENCES,
  type CatalogReferences,
} from '../application/ports/catalog-references';
import { REGISTRY_CIPHER, type RegistryCipher } from '../application/ports/registry-cipher';
import {
  CERTIFICATION_TYPE_SEED,
  type CertificationTypeSeed,
} from '../application/ports/type-seed';
import {
  CERTIFICATION_REGISTRY_REPOSITORY,
  type CertificationRegistryRepository,
} from '../application/ports/registry.repository';
import {
  CERTIFICATION_MAIL_POLICY,
  type CertificationMailPolicy,
} from '../application/ports/review.ports';
import {
  CERTIFICATION_REVIEW_AREA,
  TYPE_REVISION_SUBJECT_KIND,
} from '../application/registry/certification-review';
import { TypeRevisionReverter } from '../application/registry/registry-reverters';
import type { RegistryDependencies } from '../application/registry/registry.shared';
import {
  TYPE_LANGUAGE_WORDS,
  type TypeLanguageWordsSource,
} from '../application/ports/type-language-words';
import { AddTypeLanguageSystem } from '../application/use-cases/add-type-language-system.use-case';
import { IssuerActivate } from '../application/use-cases/issuer-activate.use-case';
import { IssuerAddContact } from '../application/use-cases/issuer-add-contact.use-case';
import { IssuerApproveReactivation } from '../application/use-cases/issuer-approve-reactivation.use-case';
import { IssuerCloseToNew } from '../application/use-cases/issuer-close-to-new.use-case';
import { IssuerCreate } from '../application/use-cases/issuer-create.use-case';
import { IssuerDerecognise } from '../application/use-cases/issuer-derecognise.use-case';
import { IssuerExpertReferenceRead } from '../application/use-cases/issuer-expert-reference-read.use-case';
import { IssuerProposalReject } from '../application/use-cases/issuer-proposal-reject.use-case';
import { IssuerProposalWithdraw } from '../application/use-cases/issuer-proposal-withdraw.use-case';
import { IssuerRead } from '../application/use-cases/issuer-read.use-case';
import { IssuerRequestReactivation } from '../application/use-cases/issuer-request-reactivation.use-case';
import { IssuerRetireContact } from '../application/use-cases/issuer-retire-contact.use-case';
import { IssuersList } from '../application/use-cases/issuers-list.use-case';
import {
  SendDerecognitionMail,
  type DerecognitionMailDependencies,
} from '../application/use-cases/send-derecognition-mail.use-case';
import { TypeApprovalRuleChange } from '../application/use-cases/type-approval-rule-change.use-case';
import { TypeApprovalRuleRead } from '../application/use-cases/type-approval-rule-read.use-case';
import { TypeApproveCreation } from '../application/use-cases/type-approve-creation.use-case';
import { TypeApproveReactivation } from '../application/use-cases/type-approve-reactivation.use-case';
import { TypeApproveRelaxation } from '../application/use-cases/type-approve-relaxation.use-case';
import { loadBadgeArtworkKeys } from './badge-artwork-keys';
import { TypeCreate } from '../application/use-cases/type-create.use-case';
import { TypeDeactivate } from '../application/use-cases/type-deactivate.use-case';
import { TypeNewOptions } from '../application/use-cases/type-new-options.use-case';
import { TypeProposalReject } from '../application/use-cases/type-proposal-reject.use-case';
import { TypeProposalWithdraw } from '../application/use-cases/type-proposal-withdraw.use-case';
import { TypeRead } from '../application/use-cases/type-read.use-case';
import { TypeRequestReactivation } from '../application/use-cases/type-request-reactivation.use-case';
import { TypeSaveRevision } from '../application/use-cases/type-save-revision.use-case';
import { TypesList } from '../application/use-cases/types-list.use-case';
import { PrismaCertificationRegistryRepository } from './prisma-certification-registry.repository';
import { FileTypeLanguageWords } from './seed/file-type-language-words';
import { SubjectKeyRegistryCipher } from './subject-key-registry-cipher';
import { CERTIFICATION_SYSTEM_CHANGES } from './system-changes';

export const REGISTRY_DEPENDENCIES = Symbol('CERTIFICATION_REGISTRY_DEPENDENCIES');
const TYPE_REVISION_REVERTER = Symbol('CERTIFICATION_TYPE_REVISION_REVERTER');
const DERECOGNITION_MAIL_DEPENDENCIES = Symbol('CERTIFICATION_DERECOGNITION_MAIL_DEPENDENCIES');

/** The admin use cases behind the type and registry pages (slice 12). */
export const registryUseCases = [
  TypesList,
  TypeRead,
  TypeSaveRevision,
  TypeDeactivate,
  TypeRequestReactivation,
  TypeApproveRelaxation,
  TypeApproveReactivation,
  TypeProposalReject,
  TypeProposalWithdraw,
  TypeApproveCreation,
  TypeNewOptions,
  TypeApprovalRuleRead,
  TypeApprovalRuleChange,
  IssuersList,
  IssuerRead,
  IssuerExpertReferenceRead,
  IssuerCreate,
  IssuerActivate,
  IssuerCloseToNew,
  IssuerDerecognise,
  IssuerRequestReactivation,
  IssuerApproveReactivation,
  IssuerProposalReject,
  IssuerProposalWithdraw,
  IssuerAddContact,
  IssuerRetireContact,
] as const;

const useCaseProviders: readonly FactoryProvider[] = registryUseCases.map(
  (type): FactoryProvider => ({
    provide: type,
    inject: [USE_CASE_GATE, REGISTRY_DEPENDENCIES],
    useFactory: (gate: UseCaseGate, deps: RegistryDependencies) => new type(gate, deps),
  }),
);

/**
 * The type and issuer registry (certification design 3.5, 3.6, 7.1, 7.2, 12; slice 12): the
 * store, the cipher of the admin text, the admin use cases and the derecognition mail.
 */
export const registryProviders: readonly Provider[] = [
  {
    provide: CERTIFICATION_REGISTRY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CertificationRegistryRepository =>
      new PrismaCertificationRegistryRepository(prisma),
  },
  {
    provide: REGISTRY_CIPHER,
    inject: [
      SUBJECT_KEY_SERVICE,
      UNIT_OF_WORK,
      CERTIFICATION_REGISTRY_REPOSITORY,
      ID_GENERATOR,
      CLOCK,
    ],
    useFactory: (
      keys: SubjectKeyService,
      unitOfWork: UnitOfWork,
      registry: CertificationRegistryRepository,
      ids: IdGenerator,
      clock: Clock,
    ): RegistryCipher => new SubjectKeyRegistryCipher(keys, unitOfWork, registry, ids, clock),
  },
  {
    provide: REGISTRY_DEPENDENCIES,
    inject: [
      UNIT_OF_WORK,
      CERTIFICATION_REGISTRY_REPOSITORY,
      REGISTRY_CIPHER,
      STEP_UP_CONSUMER,
      AUDIT_WRITER,
      OUTBOX_WRITER,
      CLOCK,
      ID_GENERATOR,
      MARKET_LOCALES,
      SYSTEM_REQUEST_RECORDER,
      CATALOG_REFERENCES,
    ],
    useFactory: (
      unitOfWork: UnitOfWork,
      registry: CertificationRegistryRepository,
      cipher: RegistryCipher,
      stepUp: StepUpProofConsumer,
      audit: AuditWriter,
      outbox: OutboxWriter,
      clock: Clock,
      ids: IdGenerator,
      locales: MarketLocales,
      review: SystemRequestRecorder,
      catalog: CatalogReferences,
    ): RegistryDependencies => ({
      unitOfWork,
      registry,
      cipher,
      stepUp,
      audit,
      outbox,
      clock,
      ids,
      review,
      supportedLocales: (market: MarketContext) => locales.published(market),
      writableLocales: (market: MarketContext) => locales.writable(market),
      badgeArtworkKeys: loadBadgeArtworkKeys(),
      catalog,
    }),
  },
  {
    provide: TYPE_REVISION_REVERTER,
    inject: [REGISTRY_DEPENDENCIES, AUTHORISATION_CHECK],
    useFactory: (deps: RegistryDependencies, authorisation: AuthorisationCheck) =>
      new TypeRevisionReverter(deps, authorisation),
  },
  CERTIFICATION_SYSTEM_CHANGES.reverter(
    TYPE_REVISION_SUBJECT_KIND,
    CERTIFICATION_REVIEW_AREA,
    TYPE_REVISION_REVERTER,
  ),
  {
    provide: DERECOGNITION_MAIL_DEPENDENCIES,
    inject: [
      UNIT_OF_WORK,
      CERTIFICATION_REGISTRY_REPOSITORY,
      SELLER_OWNER_CONTACT,
      MAIL_TRANSPORT,
      MAIL_TEXTS,
      CERTIFICATION_MAIL_POLICY,
    ],
    useFactory: (
      unitOfWork: UnitOfWork,
      registry: CertificationRegistryRepository,
      contacts: SellerOwnerContact,
      transport: MailTransport,
      mailTexts: MailTextsReader,
      mailPolicy: CertificationMailPolicy,
    ): DerecognitionMailDependencies => ({
      unitOfWork,
      registry,
      contacts,
      transport,
      mailTexts,
      mailPolicy,
    }),
  },
  {
    provide: SendDerecognitionMail,
    inject: [USE_CASE_GATE, DERECOGNITION_MAIL_DEPENDENCIES],
    useFactory: (gate: UseCaseGate, deps: DerecognitionMailDependencies) =>
      new SendDerecognitionMail(gate, deps),
  },
  {
    // The create use case also needs the Market's seed codes, which a new type never takes.
    provide: TypeCreate,
    inject: [USE_CASE_GATE, REGISTRY_DEPENDENCIES, CERTIFICATION_TYPE_SEED],
    useFactory: (gate: UseCaseGate, deps: RegistryDependencies, seed: CertificationTypeSeed) =>
      new TypeCreate(gate, {
        ...deps,
        reservedTypeCodes: (market: MarketContext) => seed.types(market).map((t) => t.code),
      }),
  },
  { provide: TYPE_LANGUAGE_WORDS, useFactory: () => new FileTypeLanguageWords() },
  {
    provide: AddTypeLanguageSystem,
    inject: [USE_CASE_GATE, REGISTRY_DEPENDENCIES, TYPE_LANGUAGE_WORDS],
    useFactory: (gate: UseCaseGate, deps: RegistryDependencies, words: TypeLanguageWordsSource) =>
      new AddTypeLanguageSystem(gate, { ...deps, words }),
  },
  ...useCaseProviders,
];
