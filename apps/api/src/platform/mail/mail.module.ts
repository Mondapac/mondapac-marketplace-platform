import { Module, type DynamicModule, type Type } from '@nestjs/common';
import type { AppConfig } from '../config/app-config';
import type { Clock } from '@mondapac/shared-kernel';
import { CLOCK } from '../clock/clock.module';
import { APP_CONFIG } from '../config/config.module';
import { MarketRegistry } from '../market-config/market-registry';
import { MarketContextFactory } from '../market-context/market-context.factory';
import {
  MAIL_COMPANY_DETAILS,
  rememberedFor,
  type MailCompanyDetailsSource,
} from './layout/company-details';
import { LaidOutMailTransport, mailLayoutSettings } from './layout/laid-out-mail-transport';
import { MAIL_TRANSPORT, type MailAdapter } from './mail-transport';
import { MailpitHttpTransport, UnconfiguredMailTransport } from './mailpit-http-transport';

/** The local catcher is a stand-in; it is refused unless the environment says so explicitly. */
export class MailCatcherNotAllowedError extends Error {
  override readonly name = 'MailCatcherNotAllowedError';
  constructor() {
    super(
      'MAIL_CATCHER_URL is a local stand-in: set NODE_ENV explicitly to development or test, ' +
        'or unset MAIL_CATCHER_URL',
    );
  }
}

/** Chooses the adapter from the configuration (identity design 9). */
export function mailTransportFor(config: AppConfig): MailAdapter {
  if (config.mailCatcherUrl === null) return new UnconfiguredMailTransport();
  if (!config.nodeEnvExplicit || config.nodeEnv === 'production') {
    throw new MailCatcherNotAllowedError();
  }
  return new MailpitHttpTransport(config.mailCatcherUrl);
}

/**
 * Global: exports the port's token only (identity design 9; ADR-0023, note on ADR-0008).
 * `app.module.ts` passes the module that provides and exports `MAIL_COMPANY_DETAILS` (settings'
 * Business details, footer management phase 4), so `platform/` imports no module.
 */
@Module({})
export class MailModule {
  static register(companyDetailsProvider: Type): DynamicModule {
    return {
      module: MailModule,
      global: true,
      imports: [companyDetailsProvider],
      providers: [
        {
          provide: MAIL_TRANSPORT,
          inject: [APP_CONFIG, MarketRegistry, MarketContextFactory, MAIL_COMPANY_DETAILS, CLOCK],
          // Every mail is laid out by the email standard before the adapter sends it.
          useFactory: (
            config: AppConfig,
            markets: MarketRegistry,
            contexts: MarketContextFactory,
            details: MailCompanyDetailsSource,
            clock: Clock,
          ) => {
            // One read of the Business details per Market a minute, however many mails go out.
            const remembered = rememberedFor(details, 60_000, () => clock.now().epochMilliseconds);
            return new LaidOutMailTransport(mailTransportFor(config), (message) =>
              mailLayoutSettings(markets, message, {
                details: remembered,
                marketOf: (sent) => {
                  const context = contexts.forMarket(sent.marketId);
                  return context.ok ? context.value : null;
                },
              }),
            );
          },
        },
      ],
      exports: [MAIL_TRANSPORT],
    };
  }
}
