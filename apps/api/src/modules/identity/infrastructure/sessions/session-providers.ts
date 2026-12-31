import type { FactoryProvider } from '@nestjs/common';
import type { AppConfig } from '../../../../platform/config/app-config';
import { APP_CONFIG } from '../../../../platform/config/config.module';
import { AUDIT_WRITER, type AuditWriter } from '../../../../platform/audit/audit-writer';
import { PrismaService } from '../../../../platform/persistence/prisma.service';
import {
  ACTING_SESSION_REPOSITORY,
  HANDOVER_TOKENS,
  type ActingSessionRepository,
} from '../../application/ports/acting-session.repository';
import {
  SESSION_REPOSITORY,
  type SessionRepository,
} from '../../application/ports/session.repository';
import {
  SESSION_TOKENS,
  THROTTLE_KEYS,
  type SessionTokens,
  type ThrottleKeys,
} from '../../application/ports/session-secrets';
import {
  SIGN_IN_RECORD_REPOSITORY,
  type SignInRecordRepository,
} from '../../application/ports/sign-in-record.repository';
import {
  THROTTLE_REPOSITORY,
  type ThrottleRepository,
} from '../../application/ports/throttle.repository';
import { HmacThrottleKeys, identityThrottleSecret } from './hmac-throttle-keys';
import { PrismaActingSessionRepository } from './prisma-acting-session.repository';
import { PrismaSessionRepository } from './prisma-session.repository';
import { PrismaSignInRecordRepository } from './prisma-sign-in-record.repository';
import { PrismaThrottleRepository } from './prisma-throttle.repository';
import { RandomHandoverTokens, RandomSessionTokens } from './random-session-tokens';

/**
 * Binds the session, throttle and sign-in-record ports of slice 2. They live in
 * `infrastructure/` because only this layer may reach `PrismaService` (dependency-cruiser
 * `persistence-internals-are-private`); the module file imports these providers.
 */
export const sessionProviders: readonly FactoryProvider[] = [
  {
    // SEL-08 (ADR-0088): ending sessions also ends, and audits, the openings that depend on them.
    provide: SESSION_REPOSITORY,
    inject: [PrismaService, ACTING_SESSION_REPOSITORY, AUDIT_WRITER],
    useFactory: (
      prisma: PrismaService,
      acting: ActingSessionRepository,
      audit: AuditWriter,
    ): SessionRepository => new PrismaSessionRepository(prisma, { acting, audit }),
  },
  {
    provide: ACTING_SESSION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ActingSessionRepository =>
      new PrismaActingSessionRepository(prisma),
  },
  {
    provide: HANDOVER_TOKENS,
    useFactory: (): SessionTokens => new RandomHandoverTokens(),
  },
  {
    provide: THROTTLE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ThrottleRepository => new PrismaThrottleRepository(prisma),
  },
  {
    provide: SIGN_IN_RECORD_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SignInRecordRepository =>
      new PrismaSignInRecordRepository(prisma),
  },
  {
    provide: SESSION_TOKENS,
    useFactory: (): SessionTokens => new RandomSessionTokens(),
  },
  {
    // The local stand-in of the throttle secret refuses production (H4; open until K1).
    provide: THROTTLE_KEYS,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): ThrottleKeys =>
      new HmacThrottleKeys(identityThrottleSecret(config)),
  },
];
