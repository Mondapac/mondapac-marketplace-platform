import type { FactoryProvider } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { CLOCK } from '../../../../platform/clock/clock.module';
import { APP_CONFIG } from '../../../../platform/config/config.module';
import type { AppConfig } from '../../../../platform/config/app-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PrismaService } from '../../../../platform/persistence/prisma.service';
import {
  EXTERNAL_IDENTITY_REPOSITORY,
  type ExternalIdentityRepository,
} from '../../application/ports/external-identity.repository';
import {
  ONE_TAP_TOKEN_REPOSITORY,
  type OneTapTokenRepository,
} from '../../application/ports/one-tap-token.repository';
import {
  SIGN_IN_PROVIDER_FLOW_SECRETS,
  SIGN_IN_PROVIDERS_PORT,
  type SignInProviderFlowSecrets,
  type SignInProviders,
} from '../../application/ports/sign-in-providers';
import { SIGN_IN_METHOD_SWITCHES_PORT } from '../../application/ports/sign-in-method-switches';
import { IDENTITY_SIGN_IN_SWITCHES } from '../../contracts/sign-in-switches.binding';
import { CombinedSignInProviders } from './combined-sign-in-providers';
import { FacebookSignInProvider } from './facebook-sign-in-provider';
import { HmacFlowSecrets } from './hmac-flow-secrets';
import { LateBoundSignInMethodSwitches } from './late-bound-sign-in-method-switches';
import { OidcSignInProviders } from './oidc-sign-in-providers';
import { PrismaExternalIdentityRepository } from './prisma-external-identity.repository';
import { PrismaOneTapTokenRepository } from './prisma-one-tap-token.repository';

/** Binds the ports of social sign-in: the providers, their switches, the flow secrets, the identity rows and the One Tap tokens. */
export const socialSignInProviders: readonly FactoryProvider[] = [
  {
    provide: SIGN_IN_PROVIDERS_PORT,
    inject: [MarketRegistry, APP_CONFIG, CLOCK],
    useFactory: (markets: MarketRegistry, config: AppConfig, clock: Clock): SignInProviders =>
      new CombinedSignInProviders([
        new OidcSignInProviders(markets, config, clock),
        new FacebookSignInProvider(markets, config, clock),
      ]),
  },
  {
    provide: SIGN_IN_METHOD_SWITCHES_PORT,
    useFactory: () => new LateBoundSignInMethodSwitches(),
  },
  // What settings binds the switches through (restricted contract).
  {
    provide: IDENTITY_SIGN_IN_SWITCHES,
    inject: [SIGN_IN_METHOD_SWITCHES_PORT],
    useFactory: (switches: LateBoundSignInMethodSwitches) => switches,
  },
  {
    provide: SIGN_IN_PROVIDER_FLOW_SECRETS,
    useFactory: (): SignInProviderFlowSecrets => new HmacFlowSecrets(),
  },
  {
    provide: EXTERNAL_IDENTITY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ExternalIdentityRepository =>
      new PrismaExternalIdentityRepository(prisma),
  },
  {
    provide: ONE_TAP_TOKEN_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OneTapTokenRepository =>
      new PrismaOneTapTokenRepository(prisma),
  },
];
