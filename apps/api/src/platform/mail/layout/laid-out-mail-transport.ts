import { marketIntlLocale } from '../../market-config/market-config';
import type { MarketRegistry } from '../../market-config/market-registry';
import type { MailAdapter, MailMessage, MailTransport } from '../mail-transport';
import { readMailText } from './mail-document';
import { renderHtml, renderPlainText, type MailLayoutSettings } from './render-mail';

/** A Market's frame settings from its configuration (`mailLayout`; absent: plain text only). */
export function mailLayoutSettings(
  markets: MarketRegistry,
  message: MailMessage,
): MailLayoutSettings {
  const market = markets.get(message.marketId);
  const layout = market.mailLayout;
  return {
    // `lang` of the HTML part: the Market's language with its region (ADR-0057 decision 3).
    locale: marketIntlLocale(market),
    html: layout?.html ?? false,
    assetBaseUrl: layout?.assetBaseUrl ?? null,
    supportEmail: layout?.supportEmail ?? null,
    companyLine: layout?.companyLine ?? null,
    linkOrigins: layout?.linkOrigins ?? [],
  };
}

/**
 * The {@link MailTransport} every module gets (Mondapac email standard v1.0): reads the composed
 * text into the standard's parts, wraps the plain text in the MONDAPAC frame (section 7) and, when
 * the Market sends one, adds the HTML part (sections 2, 4, 9). The adapter then sends the
 * laid-out mail. No module lays out a mail itself, so a new mail follows the standard by sending
 * through this port.
 */
export class LaidOutMailTransport implements MailTransport {
  constructor(
    private readonly adapter: MailAdapter,
    private readonly settingsOf: (message: MailMessage) => MailLayoutSettings,
  ) {}

  send(message: MailMessage): Promise<void> {
    const settings = this.settingsOf(message);
    const doc = readMailText(message.text, message.family, message.subject);
    const html = renderHtml(doc, message.subject, settings, message.marketingTopic);
    return this.adapter.send({
      to: message.to,
      from: message.from,
      subject: message.subject,
      text: renderPlainText(doc, settings),
      ...(html === null ? {} : { html }),
      ...(message.listUnsubscribe === undefined
        ? {}
        : { listUnsubscribe: message.listUnsubscribe }),
    });
  }
}
