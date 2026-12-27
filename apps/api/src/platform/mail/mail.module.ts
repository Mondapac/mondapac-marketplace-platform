import { Module, type DynamicModule, type Type } from '@nestjs/common';
import type { AppConfig } from '../config/app-config';
import type { Clock } from '@mondapac/shared-kernel';
import { CLOCK } from '../clock/clock.module';
import { APP_CONFIG } from '../config/config.module';
import { CONNECTIONS, type Connections } from '../connections/connections';
import { MarketRegistry } from '../market-config/market-registry';
import { MarketContextFactory } from '../market-context/market-context.factory';
import {
  MAIL_COMPANY_DETAILS,
  MAIL_SENDER_IDENTITY,
  rememberedFor,
  type MailCompanyDetailsSource,
} from './layout/company-details';
import {
  LaidOutMailTransport,
  mailLayoutSettings,
  mailPreviewer,
  mailSenderIdentity,
  type MailCompanySource,
} from './layout/laid-out-mail-transport';
import { LiveMailSendingSwitch } from './live-mail-sending-switch';
import { MAIL_BLOCKS, type MailBlocks } from './mail-blocks';
import { MAIL_PREVIEWER, MAIL_TRANSPORT, type MailAdapter } from './mail-transport';
import { MailpitHttpTransport, UnconfiguredMailTransport } from './mailpit-http-transport';
import { sesKeyOf } from './ses/ses-key';
import { SesMailAdapter } from './ses/ses-mail-adapter';
import { SwitchedMailAdapter } from './switched-mail-adapter';
import {
  MAIL_TEXT_STORE,
  MAIL_TEXTS,
  mailTextsReader,
  type MailTextStore,
  type MailTextsTiming,
} from './texts/mail-texts-in-force';

/**
 * A publish, a reset and the emergency return reach every mail within `rememberMs`. A mail never waits
 * longer than `deadlineMs` for the edited texts: it then goes out with the default ones.
 */
const MAIL_TEXTS_TIMING: MailTextsTiming = {
  rememberMs: 15_000,
  deadlineMs: 2_000,
  retryAfterMs: 2_000,
};

const REMEMBERED_COMPANY_DETAILS = Symbol('REMEMBERED_COMPANY_DETAILS');
const COMPANY_SOURCE = Symbol('MAIL_COMPANY_SOURCE');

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
 * Global: exports the ports' tokens only (identity design 9; ADR-0023, note on ADR-0008).
 * `app.module.ts` passes the module that provides and exports `MAIL_COMPANY_DETAILS` (settings'
 * Business details, footer management phase 4) and the one that provides `MAIL_TEXT_STORE`
 * (notifications' edited texts, ADR-0075) and the one that provides `MAIL_BLOCKS` (notifications'
 * blocked addresses), so `platform/` imports no module.
 */
@Module({})
export class MailModule {
  static register(
    companyDetailsProvider: Type,
    mailTextStoreProvider: Type,
    mailBlocksProvider: Type,
  ): DynamicModule {
    return {
      module: MailModule,
      global: true,
      imports: [companyDetailsProvider, mailTextStoreProvider, mailBlocksProvider],
      providers: [
        {
          // One read of the Business details per Market a minute, however many mails go out; the
          // frame and the sender check share it.
          provide: REMEMBERED_COMPANY_DETAILS,
          inject: [MAIL_COMPANY_DETAILS, CLOCK],
          useFactory: (details: MailCompanyDetailsSource, clock: Clock) =>
            rememberedFor(details, 60_000, () => clock.now().epochMilliseconds),
        },
        {
          // The frame of a mail that is sent and of one that is only shown read the same details.
          provide: COMPANY_SOURCE,
          inject: [MarketContextFactory, REMEMBERED_COMPANY_DETAILS],
          useFactory: (
            contexts: MarketContextFactory,
            details: MailCompanyDetailsSource,
          ): MailCompanySource => ({
            details,
            marketOf: ({ marketId }) => {
              const context = contexts.forMarket(marketId);
              return context.ok ? context.value : null;
            },
          }),
        },
        {
          provide: MAIL_SENDER_IDENTITY,
          inject: [MarketRegistry, REMEMBERED_COMPANY_DETAILS],
          useFactory: mailSenderIdentity,
        },
        {
          provide: MAIL_TEXTS,
          inject: [MAIL_TEXT_STORE],
          // A steady clock: a step of the wall clock must not keep an old text in force.
          useFactory: (store: MailTextStore) =>
            mailTextsReader(store, MAIL_TEXTS_TIMING, () => performance.now()),
        },
        {
          provide: MAIL_TRANSPORT,
          inject: [
            APP_CONFIG,
            MarketRegistry,
            COMPANY_SOURCE,
            CONNECTIONS,
            LiveMailSendingSwitch,
            MAIL_BLOCKS,
          ],
          // Every mail is laid out by the email standard before the adapter sends it.
          useFactory: (
            config: AppConfig,
            markets: MarketRegistry,
            company: MailCompanySource,
            connections: Connections,
            live: LiveMailSendingSwitch,
            blocks: MailBlocks,
          ) =>
            new LaidOutMailTransport(
              new SwitchedMailAdapter(
                mailTransportFor(config),
                new SesMailAdapter(config.mailSes, (marketId) => sesKeyOf(connections, marketId)),
                live,
                blocks,
                config.mailSes !== null,
              ),
              (message) => mailLayoutSettings(markets, message, company),
            ),
        },
        {
          provide: MAIL_PREVIEWER,
          inject: [MarketRegistry, COMPANY_SOURCE],
          useFactory: mailPreviewer,
        },
      ],
      exports: [MAIL_TRANSPORT, MAIL_PREVIEWER, MAIL_SENDER_IDENTITY, MAIL_TEXTS],
    };
  }
}
