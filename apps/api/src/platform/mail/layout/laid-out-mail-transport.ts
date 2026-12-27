import { Logger } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import { marketIntlLocale } from '../../market-config/market-config';
import type { MarketRegistry } from '../../market-config/market-registry';
import {
  MailSendError,
  type LaidOutMail,
  type LaidOutMessage,
  type MailAdapter,
  type MailMessage,
  type MailPreviewer,
  type MailTransport,
} from '../mail-transport';
import {
  companyLineOf,
  namesTheSender,
  type MailCompanyDetailsSource,
  type MailSenderIdentity,
} from './company-details';
import { readMailText } from './mail-document';
import { renderHtml, renderPlainText, type MailLayoutSettings } from './render-mail';

/** Where a mail's company details come from: the Market's Business details. */
export interface MailCompanySource {
  readonly details: MailCompanyDetailsSource;
  /** The Market's context for the read; null when the Market is not hosted here. */
  readonly marketOf: (message: LaidOutMessage) => MarketContext | null;
}

const logger = new Logger('MailLayout');

/**
 * A Market's frame settings from its configuration (`mailLayout`; absent: plain text only, with
 * no company line). The company line is built from Settings › General › Business details once a
 * legal name is set there (footer management phase 4); until then, or when the store cannot be
 * read, it is the configured `companyLine`, so a mail never goes out without one because of a
 * read failure. A failed read is logged with the Market and the error's class only (Hassan and
 * Mohammad, PR 1936): a mail sent inside a unit of work, or a lasting reader fault, shows up.
 *
 * A marketing mail is the exception (marketing plan PR 5.3): unless Business details name the
 * sender in full it is refused as `mail.transport-unconfigured`, whoever sends it.
 */
export async function mailLayoutSettings(
  markets: MarketRegistry,
  message: LaidOutMessage,
  company: MailCompanySource | null = null,
): Promise<MailLayoutSettings> {
  const { settings, isSenderNamed } = await readLayoutSettings(markets, message, company);
  if (message.family === 'marketing' && company !== null && !isSenderNamed) {
    throw new MailSendError('mail.transport-unconfigured');
  }
  return settings;
}

/** The settings of {@link mailLayoutSettings}, and whether Business details name the sender in full. */
async function readLayoutSettings(
  markets: MarketRegistry,
  message: LaidOutMessage,
  company: MailCompanySource | null,
): Promise<{ readonly settings: MailLayoutSettings; readonly isSenderNamed: boolean }> {
  const market = markets.get(message.marketId);
  const layout = market.mailLayout;
  let companyLine = layout?.companyLine ?? null;
  let identified = false;
  const context = layout === undefined ? null : (company?.marketOf(message) ?? null);
  if (company !== null && context !== null) {
    try {
      const details = await company.details.read(context);
      identified = namesTheSender(details, layout?.businessNumber ?? null);
      if (details !== null) {
        companyLine = companyLineOf(
          details,
          layout?.businessNumber ?? null,
          market.customers?.address.countryCode ?? null,
        );
      }
    } catch (error) {
      logger.warn({
        msg: 'mail.company-line.read-failed',
        marketId: message.marketId,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
  return {
    settings: {
      // `lang` of the HTML part: the Market's language with its region (ADR-0057 decision 3).
      locale: marketIntlLocale(market),
      html: layout?.html ?? false,
      assetBaseUrl: layout?.assetBaseUrl ?? null,
      supportEmail: layout?.supportEmail ?? null,
      companyLine,
      linkOrigins: layout?.linkOrigins ?? [],
      trackingHosts: layout?.trackingHosts ?? [],
    },
    isSenderNamed: identified,
  };
}

/** The two parts of a mail, as an adapter sends them. */
function layOut(message: LaidOutMessage, market: MailLayoutSettings): LaidOutMail {
  const settings =
    message.language === undefined ? market : { ...market, locale: message.language };
  const doc = message.document ?? readMailText(message.text, message.family, message.subject);
  return {
    text: renderPlainText(doc, settings),
    html: renderHtml(doc, message.subject, settings, message.marketingTopic),
  };
}

/**
 * {@link MailPreviewer} by the same settings and the same layout as a mail that is sent. It shows a marketing
 * mail also while the Market's Business details would stop its send, and it has no way to send one.
 */
export function mailPreviewer(
  markets: MarketRegistry,
  company: MailCompanySource | null,
): MailPreviewer {
  return {
    async layOut(message) {
      return layOut(message, (await readLayoutSettings(markets, message, company)).settings);
    },
  };
}

/** {@link MailSenderIdentity} by the same rule and the same read as the footer's company line. */
export function mailSenderIdentity(
  markets: MarketRegistry,
  details: MailCompanyDetailsSource,
): MailSenderIdentity {
  return {
    async isIdentified(market) {
      const layout = markets.get(market.marketId).mailLayout;
      if (layout === undefined) return false;
      try {
        return namesTheSender(await details.read(market), layout.businessNumber ?? null);
      } catch (error) {
        logger.warn({
          msg: 'mail.company-line.read-failed',
          marketId: market.marketId,
          error: error instanceof Error ? error.name : 'unknown',
        });
        return false;
      }
    },
  };
}

/**
 * The {@link MailTransport} every module gets (Mondapac email standard v1.0): takes the mail's typed
 * document, or reads the composed text into the standard's parts when it has none, wraps the plain
 * text in the MONDAPAC frame (section 7) and, when the Market sends one, adds the HTML part
 * (sections 2, 4, 9). The adapter then sends the
 * laid-out mail. No module lays out a mail itself, so a new mail follows the standard by sending
 * through this port.
 */
export class LaidOutMailTransport implements MailTransport {
  constructor(
    private readonly adapter: MailAdapter,
    private readonly settingsOf: (message: MailMessage) => Promise<MailLayoutSettings>,
  ) {}

  async send(message: MailMessage): Promise<void> {
    // No marketing mail without its one-click unsubscribe, whoever sends it.
    if (message.family === 'marketing' && message.listUnsubscribe === undefined) {
      throw new MailSendError('mail.transport-unconfigured');
    }
    // Nor one that the document calls something else than the message does.
    if (message.document !== undefined && message.document.family !== message.family) {
      throw new MailSendError('mail.transport-unconfigured');
    }
    const { text, html } = layOut(message, await this.settingsOf(message));
    await this.adapter.send({
      mail: message.mail,
      marketId: message.marketId,
      family: message.family,
      ...(message.whenBlocked === undefined ? {} : { whenBlocked: message.whenBlocked }),
      ...(message.route === undefined ? {} : { route: message.route }),
      to: message.to,
      from: message.from,
      subject: message.subject,
      text,
      ...(html === null ? {} : { html }),
      ...(message.listUnsubscribe === undefined
        ? {}
        : { listUnsubscribe: message.listUnsubscribe }),
    });
  }
}
