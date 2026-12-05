import { Global, Module } from '@nestjs/common';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { MarketRegistry } from '../market-config/market-registry';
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

/** Global: exports the port's token only (identity design 9; ADR-0023, note on ADR-0008). */
@Global()
@Module({
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [APP_CONFIG, MarketRegistry],
      // Every mail is laid out by the email standard before the adapter sends it.
      useFactory: (config: AppConfig, markets: MarketRegistry) =>
        new LaidOutMailTransport(mailTransportFor(config), (message) =>
          mailLayoutSettings(markets, message),
        ),
    },
  ],
  exports: [MAIL_TRANSPORT],
})
export class MailModule {}
