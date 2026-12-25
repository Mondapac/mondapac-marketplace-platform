import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { CampaignMailOutcome, CampaignMailReadiness } from './campaign-mail';

// How marketing sends the phone notification of a campaign (marketing plan PR 5.5), in the way it
// sends the email (campaign-mail.ts): notifications joins this registry at start. It asks for the
// customer's consent to notifications, keeps the weekly limit and the quiet hours shared with
// marketing mail, and is the only one that knows a device.

/** One language of a notification. */
export interface CampaignPushText {
  readonly title: string;
  readonly body: string;
}

export interface CampaignPush {
  readonly id: Id<'CampaignEmail'>;
  readonly kind: 'offers' | 'news';
  /** By language; a customer whose language is not there gets the default one. */
  readonly texts: Readonly<Record<string, CampaignPushText>>;
  readonly defaultLanguage: string;
  /** What a tap opens on the buyer site: `/go/<slug>`, built by code. */
  readonly path: string;
  /** The end of the campaign: a device that is off until then gets nothing. */
  readonly expiresAt: Temporal.Instant;
}

/** Like a mail; `no-address` means that no device of the customer could be reached. */
export type CampaignPushOutcome = CampaignMailOutcome;
/** `senderReady`: this server has its push key and the Market lets customers turn it on. */
export type CampaignPushReadiness = CampaignMailReadiness;
export type CampaignPushSampleOutcome = 'sent' | 'no-address' | 'not-sent';

export interface CampaignPushSender {
  /** Whether notifications could go at `at`. Rule: the reader of campaigns, or the system. */
  readiness(context: CallContext, at: Temporal.Instant): Promise<CampaignPushReadiness | null>;
  /**
   * Those of these customers with a device turned on; null when it cannot be said. System actor
   * only, at most 500.
   */
  reachable(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlySet<Id<'Account'>> | null>;
  /** Emails every language, with the page a tap opens, to the calling admin's own address. */
  sendSample(
    context: CallContext,
    push: CampaignPush,
    pageUrl: string,
  ): Promise<CampaignPushSampleOutcome>;
  /** Sends to the devices of one customer. System actor only. */
  send(
    context: CallContext,
    push: CampaignPush,
    accountId: Id<'Account'>,
  ): Promise<CampaignPushOutcome>;
}

/** The single registration point. Before notifications joined, nothing is ready or sent. */
export class CampaignPushRegistry implements CampaignPushSender {
  #sender: CampaignPushSender | null = null;

  register(sender: CampaignPushSender): void {
    if (this.#sender !== null) throw new Error('the sender of campaign push is registered');
    this.#sender = sender;
  }

  async readiness(context: CallContext, at: Temporal.Instant) {
    return this.#sender === null ? null : this.#sender.readiness(context, at);
  }

  async reachable(context: CallContext, accountIds: readonly Id<'Account'>[]) {
    return this.#sender === null ? null : this.#sender.reachable(context, accountIds);
  }

  async sendSample(
    context: CallContext,
    push: CampaignPush,
    pageUrl: string,
  ): Promise<CampaignPushSampleOutcome> {
    return this.#sender === null ? 'not-sent' : this.#sender.sendSample(context, push, pageUrl);
  }

  async send(
    context: CallContext,
    push: CampaignPush,
    accountId: Id<'Account'>,
  ): Promise<CampaignPushOutcome> {
    return this.#sender === null ? 'not-sent' : this.#sender.send(context, push, accountId);
  }
}

export const CAMPAIGN_PUSH_REGISTRY = Symbol('CAMPAIGN_PUSH_REGISTRY');
