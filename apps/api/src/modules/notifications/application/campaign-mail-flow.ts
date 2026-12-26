import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import { MailSendError } from '../../../platform/mail/mail-transport';
import type {
  CampaignMail,
  CampaignMailOutcome,
  CampaignMailReadiness,
  CampaignMailSampleOutcome,
} from '../../marketing';
import { isQuietTime } from '../domain/marketing-mail-limits';
import { buyerLanguage } from './buyer-texts';
import {
  marketingContactEmail,
  sendMarketingMail,
  withMarketingFooter,
  type MarketingDependencies,
  type MarketingMailOutcome,
} from './marketing-mail-flow';

// How the email of a campaign leaves (marketing plan PR 5.3). marketing decides who, when and what;
// here each mail goes through the one rule of every marketing mail (`sendMarketingMail`), which
// asks for the consent and keeps the limits. The sample to an admin is the only other mail.

/** What the page and the job must know before anything is sent. */
export async function campaignMailReadiness(
  deps: MarketingDependencies,
  context: CallContext,
  at: Temporal.Instant,
): Promise<CampaignMailReadiness> {
  const { market } = context;
  const quiet = deps.policy.marketingQuietHours(market);
  const senderReady =
    deps.policy.unsubscribeUrls(market, SAMPLE_TOKEN) !== null &&
    (await marketingContactEmail(deps, context)) !== null &&
    (await deps.sender.isIdentified(market));
  return {
    senderReady,
    quiet: quiet === null || isQuietTime(at, deps.policy.marketTimezone(market), quiet),
  };
}

const OUTCOME: Readonly<Record<MarketingMailOutcome, CampaignMailOutcome>> = {
  sent: 'sent',
  'no-consent': 'no-consent',
  'no-address': 'no-address',
  'weekly-limit': 'weekly-limit',
  'quiet-hours': 'held',
  'sender-unconfigured': 'held',
  'unsubscribe-unconfigured': 'held',
  'contact-unconfigured': 'held',
};

const FAILED: Readonly<Record<MailSendError['code'], CampaignMailOutcome>> = {
  'mail.transport-unconfigured': 'not-sent',
  'mail.transport-unreachable': 'not-sent',
  'mail.transport-refused': 'refused',
  'mail.transport-timeout': 'unknown',
};

/** Sends to one customer, in their language when the email is written in it, with its footer. */
export async function sendCampaignMail(
  deps: MarketingDependencies,
  context: CallContext,
  mail: CampaignMail,
  accountId: Id<'Account'>,
): Promise<CampaignMailOutcome> {
  const chosen = await buyerLanguage(deps, context, accountId);
  const own = chosen === undefined ? undefined : mail.texts[chosen.language];
  const text = own ?? mail.texts[mail.defaultLanguage];
  if (text === undefined) throw new Error('campaign mail without a text in the default language');
  try {
    const outcome = await sendMarketingMail(deps, context, {
      accountId,
      kind: mail.kind,
      topic: mail.kind,
      mail: 'notifications.campaign-email',
      subject: text.subject,
      text: text.text,
      translated: own === undefined ? undefined : chosen?.messages,
      language: own === undefined ? undefined : chosen?.language,
    });
    return OUTCOME[outcome];
  } catch (error) {
    if (error instanceof MailSendError) return FAILED[error.code];
    throw error;
  }
}

/** Not a token of any customer: the unsubscribe link of a sample changes nothing. */
const SAMPLE_TOKEN = 'sample';

/**
 * Sends every language of an email to the calling admin's own confirmed address, marked as a
 * test. No consent, weekly limit or quiet hours: it is not a marketing mail to a customer.
 */
export async function sendCampaignMailSample(
  deps: MarketingDependencies,
  context: CallContext,
  mail: CampaignMail,
): Promise<CampaignMailSampleOutcome> {
  const { market } = context;
  const urls = deps.policy.unsubscribeUrls(market, SAMPLE_TOKEN);
  const contactEmail = await marketingContactEmail(deps, context);
  if (urls === null || contactEmail === null) return 'not-sent';
  const to = await deps.identity.ownAdminEmail(context);
  if (!to.ok || to.value === null) return 'no-address';
  for (const [language, { subject, text }] of Object.entries(mail.texts)) {
    const translated =
      language === mail.defaultLanguage
        ? undefined
        : (await deps.languages.translationCatalogue(context, language))?.messages;
    try {
      await deps.transport.send({
        mail: 'notifications.campaign-email',
        to: to.value,
        from: deps.policy.mailSender(market),
        subject: `[Test] ${subject}`,
        text: withMarketingFooter(deps, context, text, {
          unsubscribeUrl: urls.page,
          contactEmail,
          translated,
        }),
        family: 'marketing',
        marketId: market.marketId,
        listUnsubscribe: urls.oneClick,
        marketingTopic: mail.kind,
        ...(language === mail.defaultLanguage ? {} : { language }),
      });
    } catch (error) {
      if (error instanceof MailSendError) return 'not-sent';
      throw error;
    }
  }
  return 'sent';
}
