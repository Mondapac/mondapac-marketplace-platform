import { Logger, type Provider } from '@nestjs/common';
import type { AppConfig } from '../../../../platform/config/app-config';
import { APP_CONFIG } from '../../../../platform/config/config.module';
import { PrismaService } from '../../../../platform/persistence/prisma.service';
import { EmailMarks } from '../../application/accounts/email-marks';
import { EMAIL_MARKS } from '../../application/ports/email-marks';
import {
  IDENTITY_MARKET_POLICY,
  type IdentityMarketPolicy,
} from '../../application/ports/identity-market-policy';
import { HmacEmailMarkKeys } from './hmac-email-mark-keys';
import { PrismaEmailMarkRepository } from './prisma-email-mark.repository';

/** Binds the marks of erased accounts' addresses (marketing 3.2, R22). */
export const emailMarkProviders: Provider[] = [
  {
    provide: EMAIL_MARKS,
    inject: [APP_CONFIG, PrismaService, IDENTITY_MARKET_POLICY],
    useFactory: (config: AppConfig, prisma: PrismaService, policy: IdentityMarketPolicy) => {
      if (config.emailMarkHmac.currentVersion === null) {
        // Erased customers leave no mark, and nobody gets a first-order or friend reward.
        new Logger('EmailMarks').warn({ msg: 'identity.email-marks.not-configured' });
      }
      return new EmailMarks(
        new HmacEmailMarkKeys(config.emailMarkHmac.keys, config.emailMarkHmac.currentVersion),
        new PrismaEmailMarkRepository(prisma),
        policy,
      );
    },
  },
];
