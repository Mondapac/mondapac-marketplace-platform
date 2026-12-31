import type { Provider } from '@nestjs/common';
import type { AppConfig } from '../../../../platform/config/app-config';
import { APP_CONFIG } from '../../../../platform/config/config.module';
import { PrismaService } from '../../../../platform/persistence/prisma.service';
import {
  SELLER_SIGN_UP_JOURNEY_REPOSITORY,
  type SellerSignUpJourneyRepository,
} from '../../application/ports/seller-sign-up-journey.repository';
import {
  SELLER_SIGN_UP_REQUEST_REPOSITORY,
  type SellerSignUpRequestRepository,
} from '../../application/ports/seller-sign-up-request.repository';
import {
  SELLER_SIGN_UP_SECRETS,
  type SellerSignUpSecrets,
} from '../../application/ports/seller-sign-up-secrets';
import { identityThrottleSecret } from '../sessions/hmac-throttle-keys';
import { HmacSellerSignUpSecrets } from './hmac-seller-sign-up-secrets';
import { PrismaSellerSignUpJourneyRepository } from './prisma-seller-sign-up-journey.repository';
import { PrismaSellerSignUpRequestRepository } from './prisma-seller-sign-up-request.repository';

/** Binds the seller sign-up requests and their secrets; the key is the email codes' key (H4). */
export const sellerSignUpProviders: Provider[] = [
  {
    provide: SELLER_SIGN_UP_REQUEST_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerSignUpRequestRepository =>
      new PrismaSellerSignUpRequestRepository(prisma),
  },
  {
    provide: SELLER_SIGN_UP_JOURNEY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerSignUpJourneyRepository =>
      new PrismaSellerSignUpJourneyRepository(prisma),
  },
  {
    provide: SELLER_SIGN_UP_SECRETS,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): SellerSignUpSecrets =>
      new HmacSellerSignUpSecrets(identityThrottleSecret(config)),
  },
];
