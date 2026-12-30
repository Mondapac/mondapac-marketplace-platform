import type { FactoryProvider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { TAX_ADMIN_NAMES, type AdminNames } from '../application/ports/admin-names';
import {
  RATE_VERSION_REPOSITORY,
  type RateVersionRepository,
} from '../application/ports/rate-version.repository';
import { TAX_POLICY, type TaxPolicy } from '../application/ports/tax-policy';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
import {
  SELLER_TAX_REGISTRATION,
  type SellerTaxRegistrationReader,
} from '../../sellers/contracts/seller-tax-registration.contract';
import {
  SELLER_REGISTRATIONS,
  type SellerRegistrations,
} from '../application/ports/seller-registrations';
import { DocumentIntake } from '../../../platform/documents/document-intake';
import { MALWARE_SCANNER, type MalwareScanner } from '../../../platform/malware/malware-scanner';
import { OBJECT_STORE, type ObjectStore } from '../../../platform/storage/object-store';
import {
  SUBJECT_KEY_SERVICE,
  type SubjectKeyService,
} from '../../../platform/subject-keys/subject-key-service';
import {
  ADVISER_ANSWER_REPOSITORY,
  ADVISER_LETTER_INTAKE,
  ADVISER_LETTER_REPOSITORY,
  ADVISER_LETTER_VAULT,
  ADVISER_POLICY,
  type AdviserAnswerRepository,
  type AdviserLetterIntake,
  type AdviserLetterRepository,
  type AdviserLetterVault,
  type AdviserPolicy,
} from '../application/ports/adviser-answers';
import { ConfigAdviserPolicy, SubjectKeyAdviserLetterVault } from './adviser-letters';
import { ConfigTaxPolicy } from './config-tax-policy';
import { IdentityAdminNames } from './identity-admin-names';
import {
  PrismaAdviserAnswerRepository,
  PrismaAdviserLetterRepository,
} from './prisma-adviser-answer.repository';
import {
  OWN_REGISTRATION_REPOSITORY,
  type OwnRegistrationRepository,
} from '../application/ports/own-registrations';
import { PrismaOwnRegistrationRepository } from './prisma-own-registration.repository';
import { PrismaRateVersionRepository } from './prisma-rate-version.repository';
import { SellersRegistrations } from './sellers-registrations';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import {
  COMMISSION_TAX_RULE,
  type CommissionTaxRule,
} from '../application/ports/commission-tax-rule';
import { SettingsCommissionTaxRule } from './settings-commission-tax-rule';
import {
  TAX_SECOND_ADMIN_POLICY,
  type SecondAdminPolicy,
} from '../application/ports/second-admin-policy';

/** Binds the ports of tax. Only this layer may reach `PrismaService`. */
export const taxProviders: readonly FactoryProvider[] = [
  {
    provide: RATE_VERSION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): RateVersionRepository =>
      new PrismaRateVersionRepository(prisma),
  },
  {
    provide: TAX_ADMIN_NAMES,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade): AdminNames => new IdentityAdminNames(identity),
  },
  {
    provide: TAX_SECOND_ADMIN_POLICY,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): SecondAdminPolicy => ({
      rule: (context) => settings.taxSecondAdmin(context),
    }),
  },
  {
    provide: COMMISSION_TAX_RULE,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): CommissionTaxRule =>
      new SettingsCommissionTaxRule(settings),
  },
  {
    provide: TAX_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): TaxPolicy => new ConfigTaxPolicy(markets),
  },
  {
    provide: SELLER_REGISTRATIONS,
    inject: [SELLER_TAX_REGISTRATION],
    useFactory: (sellers: SellerTaxRegistrationReader): SellerRegistrations =>
      new SellersRegistrations(sellers),
  },
  {
    provide: OWN_REGISTRATION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OwnRegistrationRepository =>
      new PrismaOwnRegistrationRepository(prisma),
  },
  {
    provide: ADVISER_ANSWER_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdviserAnswerRepository =>
      new PrismaAdviserAnswerRepository(prisma),
  },
  {
    provide: ADVISER_LETTER_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdviserLetterRepository =>
      new PrismaAdviserLetterRepository(prisma),
  },
  {
    provide: ADVISER_LETTER_INTAKE,
    inject: [MALWARE_SCANNER],
    useFactory: (scanner: MalwareScanner): AdviserLetterIntake => new DocumentIntake(scanner),
  },
  {
    provide: ADVISER_LETTER_VAULT,
    inject: [OBJECT_STORE, SUBJECT_KEY_SERVICE],
    useFactory: (store: ObjectStore, keys: SubjectKeyService): AdviserLetterVault =>
      new SubjectKeyAdviserLetterVault(store, keys),
  },
  {
    provide: ADVISER_POLICY,
    inject: [MarketRegistry, SETTINGS_FACADE],
    useFactory: (markets: MarketRegistry, settings: SettingsFacade): AdviserPolicy =>
      new ConfigAdviserPolicy(markets, settings),
  },
];
