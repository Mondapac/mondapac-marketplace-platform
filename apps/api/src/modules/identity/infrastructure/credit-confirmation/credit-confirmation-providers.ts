import type { Provider } from '@nestjs/common';
import type { AppConfig } from '../../../../platform/config/app-config';
import { APP_CONFIG } from '../../../../platform/config/config.module';
import { PrismaService } from '../../../../platform/persistence/prisma.service';
import {
  CREDIT_CONFIRMATION_CODES,
  type CreditConfirmationCodes,
} from '../../application/ports/credit-confirmation-secrets';
import {
  CREDIT_CONFIRMATION_REPOSITORY,
  type CreditConfirmationRepository,
} from '../../application/ports/credit-confirmation.repository';
import { identityThrottleSecret } from '../sessions/hmac-throttle-keys';
import { HmacCreditConfirmationCodes } from './hmac-credit-confirmation-codes';
import { PrismaCreditConfirmationRepository } from './prisma-credit-confirmation.repository';

/** Binds the store and the secrets of the buyer's credit confirmation (marketing 3.1e). */
export const creditConfirmationProviders: Provider[] = [
  {
    provide: CREDIT_CONFIRMATION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CreditConfirmationRepository =>
      new PrismaCreditConfirmationRepository(prisma),
  },
  {
    provide: CREDIT_CONFIRMATION_CODES,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): CreditConfirmationCodes =>
      new HmacCreditConfirmationCodes(identityThrottleSecret(config)),
  },
];
