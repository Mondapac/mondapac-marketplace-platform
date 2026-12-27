import type { FactoryProvider } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { CLOCK } from '../../../platform/clock/clock.module';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import {
  SELLER_TAX_REGISTRATION,
  type SellerTaxRegistrationReader,
} from '../../sellers/contracts/seller-tax-registration.contract';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import {
  REGISTRATION_WARNING_SOURCES,
  type RegistrationWarningSources,
} from '../application/ports/registration-warning-sources';
import { FacadeRegistrationWarningSources } from './facade-registration-warning-sources';

/** A file of its own: with its adapter it is all of reporting that may name a seller's registration. */
export const registrationWarningProviders: readonly FactoryProvider[] = [
  {
    provide: REGISTRATION_WARNING_SOURCES,
    inject: [SETTINGS_FACADE, SELLER_TAX_REGISTRATION, SELLERS_FACADE, CLOCK],
    useFactory: (
      settings: SettingsFacade,
      registrations: SellerTaxRegistrationReader,
      sellers: SellersFacade,
      clock: Clock,
    ): RegistrationWarningSources =>
      new FacadeRegistrationWarningSources(settings, registrations, sellers, clock),
  },
];
