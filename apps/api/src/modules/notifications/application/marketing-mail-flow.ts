import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { MarketingTopic } from '../../../platform/mail/layout/email-tokens';
import type { MailDocument } from '../../../platform/mail/layout/mail-document';
import { MailSendError, type MailTransport } from '../../../platform/mail/mail-transport';
import { withFooterLines } from '../../../platform/mail/texts/compose-mail';
import type { MailId } from '../../../platform/mail/texts/mail-registry';
import type { MailTextsReader } from '../../../platform/mail/texts/mail-texts-in-force';
import type { IdentityFacade } from '../../identity';
import type { LanguagesFacade } from '../../languages';
import type { EmailKind, LegalFacade } from '../../legal';
import { renderTemplate, type TranslatedTexts } from '../domain/message-templates';
import { buyerTexts } from './buyer-texts';
import {
  giveMarketingMailSlotBack,
  isMarketingQuiet,
  marketingMailHold,
  takeMarketingMailSlot,
  type MarketingLimitDependencies,
  type MarketingMailHold,
} from './marketing-mail-limits-flow';
import type { SupportContactRepository } from './ports/support-contact.repository';
import type { UnsubscribeTokens } from './ports/unsubscribe-tokens';

// Marketing email and its one-click unsubscribe (personalization package 1b; owner decision 3 of
// 2026-10-18, Spam Act 2003). The one rule every marketing send goes through: it is sent only to
// a customer whose express consent to its kind `legal` holds now, it names its sender and a contact address,
// and it carries a working unsubscribe link in the text and the RFC 8058 one-click header. The
// It also keeps the limits of PR 5.3 (marketing-mail-limits-flow.ts): none in quiet hours, none
// before Business details name the sender, at most one or two a window for one customer. The
// unsubscribe link withdraws the consent in `legal` at once, with no sign-in. No address, token
// or account id reaches a log, an event or an error.

export interface MarketingDependencies extends MarketingLimitDependencies {
  readonly contacts: SupportContactRepository;
  readonly legal: LegalFacade;
  readonly identity: IdentityFacade;
  readonly languages: LanguagesFacade;
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
  readonly tokens: UnsubscribeTokens;
}

/** One marketing mail to one customer: the subject and plain text of the mail itself. */
export interface MarketingMailInput {
  readonly mail: MailId;
  readonly accountId: Id<'Account'>;
  /** The kind of mail this is: it goes only to a customer who agreed to that kind. */
  readonly kind: EmailKind;
  /** The buyer's Reviewed texts when already read (the footer is then written in them too). */
  readonly translated?: TranslatedTexts | undefined;
  /** The language of a mail that is not in the Market's own (`lang` and direction of its HTML). */
  readonly language?: string | undefined;
  readonly subject: string;
  readonly text: string;
  /** The mail as typed parts, when it has them; the footer is added to it as well. */
  readonly document?: MailDocument | undefined;
  /** The pill of the mail's HTML part (`cart` when absent). */
  readonly topic?: MarketingTopic;
}

/**
 * What happened to one marketing mail. Every outcome but `sent` is a skip, never an error: no
 * consent, no usable address, a Market without unsubscribe pages or a contact address, quiet
 * hours, a sender Business details do not name in full, or a customer whose window is full.
 */
export type MarketingMailOutcome =
  | 'sent'
  | 'no-consent'
  | 'no-address'
  | 'unsubscribe-unconfigured'
  | 'contact-unconfigured'
  | 'weekly-limit'
  | MarketingMailHold;

/** A count of zero for each outcome, for a job that adds up its mails. */
export const noMarketingMailOutcomes = (): Record<MarketingMailOutcome, number> => ({
  sent: 0,
  'no-consent': 0,
  'no-address': 0,
  'unsubscribe-unconfigured': 0,
  'contact-unconfigured': 0,
  'weekly-limit': 0,
  'quiet-hours': 0,
  'sender-unconfigured': 0,
});

/** The failures after which the mail surely did not leave; after a timeout it may have. */
const NOT_SENT: readonly string[] = [
  'mail.transport-unconfigured',
  'mail.transport-unreachable',
  'mail.transport-refused',
  'mail.recipient-blocked',
];

/** The contact address a marketing mail names; null when the Market has none. */
export async function marketingContactEmail(
  deps: Pick<MarketingDependencies, 'unitOfWork' | 'contacts' | 'policy'>,
  context: CallContext,
): Promise<string | null> {
  const { market } = context;
  const read = await deps.unitOfWork.run<string | null, never>(
    market,
    async () => {
      const latest = await deps.contacts.latest(market);
      return ok(latest === null ? deps.policy.defaultSupportEmail(market) : latest.email);
    },
    { readOnly: true },
  );
  return read.ok ? read.value : null;
}

/** Not a token of any customer: the unsubscribe link of a sample or a test changes nothing. */
export const SAMPLE_UNSUBSCRIBE_TOKEN = 'sample';

interface MarketingFooterInput {
  readonly unsubscribeUrl: string;
  readonly contactEmail: string;
  readonly translated: TranslatedTexts | undefined;
}

/** The footer of a marketing mail: who sends it, how to unsubscribe, whom to ask. */
export function marketingFooter(
  deps: Pick<MarketingDependencies, 'policy'>,
  { market }: CallContext,
  footer: MarketingFooterInput,
): string {
  const { unsubscribeUrl, contactEmail, translated } = footer;
  const { text: lines } = renderTemplate(
    'marketing-footer',
    deps.policy.defaultLocale(market),
    { senderName: deps.policy.mailSender(market).name, unsubscribeUrl, contactEmail },
    translated,
  );
  return lines;
}

export const withFooter = (text: string, footer: string): string =>
  `${text.replace(/\s+$/, '')}\n${footer}\n`;

/** The text of a marketing mail with its footer. */
export function withMarketingFooter(
  deps: Pick<MarketingDependencies, 'policy'>,
  context: CallContext,
  text: string,
  footer: MarketingFooterInput,
): string {
  return withFooter(text, marketingFooter(deps, context, footer));
}

/**
 * Sends one marketing mail to one customer account, as the system actor (marketing sends are
 * jobs). Consent is asked from `legal` right before the send, so a withdrawal stops the next mail.
 * A transport failure throws, so the caller's job or delivery retries it.
 */
export async function sendMarketingMail(
  deps: MarketingDependencies,
  context: CallContext,
  input: MarketingMailInput,
): Promise<MarketingMailOutcome> {
  const consent = await deps.legal.marketingEmailConsentOf(context, input.accountId, input.kind);
  if (!consent.ok) throw new Error('marketing-mail: the consent could not be read');
  if (!consent.value.granted) return 'no-consent';

  const hold = await marketingMailHold(deps, context);
  if (hold !== null) return hold;

  const token = deps.tokens.issue(context.market, input.accountId);
  const urls = deps.policy.unsubscribeUrls(context.market, token);
  if (urls === null) return 'unsubscribe-unconfigured';

  const contactEmail = await marketingContactEmail(deps, context);
  if (contactEmail === null) return 'contact-unconfigured';

  const to = await deps.identity.contactEmailOf(context, {
    kind: 'customer',
    accountId: input.accountId,
  });
  if (!to.ok) throw new Error('marketing-mail: the address could not be read');
  if (to.value === null) return 'no-address';

  const sender = deps.policy.mailSender(context.market);
  // Given but undefined is a mail in English: its footer is English too.
  const translated =
    'translated' in input ? input.translated : await buyerTexts(deps, context, input.accountId);
  const footer = marketingFooter(deps, context, {
    unsubscribeUrl: urls.page,
    contactEmail,
    translated,
  });
  // Again: the reads above take time, and the quiet hours may have begun meanwhile.
  const limits = await deps.rules.inForce(context);
  if (limits === null || isMarketingQuiet(deps, context, limits, deps.clock.now())) {
    return 'quiet-hours';
  }
  // Last, so a mail skipped for another reason never uses up one of the customer's mails.
  const slot = await takeMarketingMailSlot(deps, context, input.accountId, limits);
  if (slot === null) return 'weekly-limit';
  try {
    await deps.transport.send({
      to: to.value,
      from: sender,
      mail: input.mail,
      subject: input.subject,
      text: withFooter(input.text, footer),
      ...(input.document === undefined
        ? {}
        : { document: withFooterLines(input.document, footer) }),
      family: 'marketing',
      marketId: context.market.marketId,
      listUnsubscribe: urls.oneClick,
      ...(input.topic === undefined ? {} : { marketingTopic: input.topic }),
      ...(input.language === undefined ? {} : { language: input.language }),
    });
  } catch (error) {
    if (error instanceof MailSendError && NOT_SENT.includes(error.code)) {
      await giveMarketingMailSlotBack(deps, context, input.accountId, slot);
      // The customer has no address that takes our mail; to try again would change nothing.
      if (error.code === 'mail.recipient-blocked') return 'no-address';
    }
    throw error;
  }
  return 'sent';
}

export type UnsubscribeFailure = { readonly code: 'notifications.unsubscribe-link-invalid' };

/**
 * Whether an unsubscribe link is valid, for the storefront page before the click. Changes
 * nothing: a link scanner that opens the page never unsubscribes anyone.
 */
export function checkUnsubscribeLink(
  deps: Pick<MarketingDependencies, 'tokens'>,
  context: CallContext,
  input: { readonly token: unknown },
): Result<{ readonly valid: true }, UnsubscribeFailure> {
  return deps.tokens.verify(context.market, input?.token) === null
    ? err({ code: 'notifications.unsubscribe-link-invalid' })
    : ok({ valid: true });
}

/**
 * The one-click unsubscribe (RFC 8058 POST, or the button of the storefront page): withdraws the
 * marketing email consent of the account the link names. A second click answers the same.
 */
export async function unsubscribeMarketingEmail(
  deps: Pick<MarketingDependencies, 'tokens' | 'legal'>,
  context: CallContext,
  input: { readonly token: unknown },
): Promise<Result<{ readonly unsubscribed: true }, UnsubscribeFailure>> {
  const accountId = deps.tokens.verify(context.market, input?.token);
  if (accountId === null) return err({ code: 'notifications.unsubscribe-link-invalid' });
  const withdrawn = await deps.legal.withdrawMarketingEmailByLink(context, accountId);
  if (!withdrawn.ok) throw new Error('unsubscribe: the consent could not be withdrawn');
  return ok({ unsubscribed: true });
}
