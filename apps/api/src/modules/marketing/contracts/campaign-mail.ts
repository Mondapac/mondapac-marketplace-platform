import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';

// How marketing sends the email of a campaign (marketing plan PR 5.3) without importing
// notifications, which sends every mail and already imports marketing: notifications joins this
// registry at start. Marketing decides who, when and what; notifications asks for the customer's
// consent, keeps the weekly limit and the quiet hours, adds the footer and the unsubscribe link,
// and is the only one that learns an address.

/** One language of a composed mail: heading, paragraphs and the button line, plain text. */
export interface CampaignMailText {
  readonly subject: string;
  readonly text: string;
}

export interface CampaignMail {
  readonly kind: 'offers' | 'news';
  /** By language; a customer whose language is not there gets the default one. */
  readonly texts: Readonly<Record<string, CampaignMailText>>;
  readonly defaultLanguage: string;
}

/**
 * What happened to the mail of one customer. `held` and `not-sent`: nothing left and nothing was
 * used up, the customer may be tried again. `refused`: it will not go through. `unknown`: it may
 * have left, so it is never repeated.
 */
export type CampaignMailOutcome =
  | 'sent'
  | 'no-consent'
  | 'no-address'
  | 'weekly-limit'
  | 'held'
  | 'not-sent'
  | 'refused'
  | 'unknown';

export interface CampaignMailReadiness {
  /** The sender is named in full, and a contact address and the unsubscribe page exist. */
  readonly senderReady: boolean;
  /** Whether marketing mail is quiet at the instant asked about. */
  readonly quiet: boolean;
}

export type CampaignMailSampleOutcome = 'sent' | 'no-address' | 'not-sent';

export interface CampaignMailSender {
  /** Whether mail could go at `at`. Rule: the reader of campaigns, or the system. */
  readiness(context: CallContext, at: Temporal.Instant): Promise<CampaignMailReadiness | null>;
  /** Sends every language to the calling admin's own address, marked as a test. */
  sendSample(context: CallContext, mail: CampaignMail): Promise<CampaignMailSampleOutcome>;
  /** Sends to one customer. System actor only. */
  send(
    context: CallContext,
    mail: CampaignMail,
    accountId: Id<'Account'>,
  ): Promise<CampaignMailOutcome>;
}

/** The single registration point. Before notifications joined, nothing is ready or sent. */
export class CampaignMailRegistry implements CampaignMailSender {
  #sender: CampaignMailSender | null = null;

  register(sender: CampaignMailSender): void {
    if (this.#sender !== null) throw new Error('the sender of campaign mail is registered');
    this.#sender = sender;
  }

  async readiness(context: CallContext, at: Temporal.Instant) {
    return this.#sender === null ? null : this.#sender.readiness(context, at);
  }

  async sendSample(context: CallContext, mail: CampaignMail): Promise<CampaignMailSampleOutcome> {
    return this.#sender === null ? 'not-sent' : this.#sender.sendSample(context, mail);
  }

  async send(
    context: CallContext,
    mail: CampaignMail,
    accountId: Id<'Account'>,
  ): Promise<CampaignMailOutcome> {
    return this.#sender === null ? 'not-sent' : this.#sender.send(context, mail, accountId);
  }
}

export const CAMPAIGN_MAIL_REGISTRY = Symbol('CAMPAIGN_MAIL_REGISTRY');
