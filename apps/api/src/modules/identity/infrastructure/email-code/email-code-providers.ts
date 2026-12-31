import type { Provider } from '@nestjs/common';
import type { AppConfig } from '../../../../platform/config/app-config';
import { APP_CONFIG } from '../../../../platform/config/config.module';
import { PrismaService } from '../../../../platform/persistence/prisma.service';
import { EMAIL_CODES, type EmailCodes } from '../../application/ports/email-code-secrets';
import {
  EMAIL_SIGN_IN_CODE_REPOSITORY,
  type EmailSignInCodeRepository,
} from '../../application/ports/email-sign-in-code.repository';
import { identityThrottleSecret } from '../sessions/hmac-throttle-keys';
import { HmacEmailCodes } from './hmac-email-codes';
import { PrismaEmailSignInCodeRepository } from './prisma-email-sign-in-code.repository';

/**
 * Binds the sign-in code store and secrets (buyer sign-in phase 1). The code's HMAC key is the
 * stack's throttle secret (domain-separated in `HmacEmailCodes`): its local stand-in refuses
 * production exactly as the throttle keys do (H4; open until K1).
 */
export const emailCodeProviders: Provider[] = [
  {
    provide: EMAIL_SIGN_IN_CODE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): EmailSignInCodeRepository =>
      new PrismaEmailSignInCodeRepository(prisma),
  },
  {
    provide: EMAIL_CODES,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): EmailCodes =>
      new HmacEmailCodes(identityThrottleSecret(config)),
  },
];
