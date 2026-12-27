import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import { MailSendError, type MailTransport } from '../../../platform/mail/mail-transport';
import type { IdentityFacade } from '../../identity';
import type { LegalFacade } from '../../legal';
import type {
  CampaignPush,
  CampaignPushOutcome,
  CampaignPushReadiness,
  CampaignPushSampleOutcome,
} from '../../marketing';
import { keptSeconds, type CustomerPushDevice } from '../domain/customer-push';
import { isQuietTime, nextQuietStart } from '../domain/marketing-mail-limits';
import { renderTemplate } from '../domain/message-templates';
import type {
  CampaignPushMessage,
  PushDelivery,
  PushOutcome,
  PushSubscriptionData,
} from '../domain/push-device';
import { buyerLanguage, type BuyerTextDependencies } from './buyer-texts';
import { customerPublicKey, customerPushEdge } from './customer-push-flow';
import {
  giveMarketingMailSlotBack,
  takeMarketingMailSlot,
  type MarketingSlotDependencies,
} from './marketing-mail-limits-flow';
import type { CustomerPushDeviceRepository } from './ports/customer-push-devices';
import type { PushSubscriptionSealer, PushTransport } from './ports/push-devices';

// How the phone notification of a campaign leaves (marketing plan PR 5.5;
// docs/modules/notifications/customer-push.md). marketing decides who, when and what; here is the
// only place that sends one to a customer. Right before each it asks for the consent to
// notifications and whether the customer is still signed in on the device, and it keeps the quiet
// hours and the two a week that marketing mail has. No push address, key or text reaches a log.

export interface CampaignPushDependencies extends BuyerTextDependencies, MarketingSlotDependencies {
  readonly identity: IdentityFacade;
  readonly legal: Pick<LegalFacade, 'marketingPushConsentOf'>;
  readonly customerDevices: CustomerPushDeviceRepository;
  readonly sealer: Pick<PushSubscriptionSealer, 'open'>;
  readonly push: PushTransport;
  readonly mail: MailTransport;
}

const logger = new Logger('CampaignPush');

const publicKeyOf = ({ push, policy }: CampaignPushDependencies, context: CallContext) =>
  customerPublicKey({ transport: push, policy }, context);

/** What the page and the job must know before anything is sent. */
export async function campaignPushReadiness(
  deps: CampaignPushDependencies,
  context: CallContext,
  at: Temporal.Instant,
): Promise<CampaignPushReadiness> {
  return {
    senderReady: (await publicKeyOf(deps, context)) !== null,
    quiet: isQuietNow(deps, context, at),
  };
}

/** A Market without quiet hours sends no marketing at all, so it is always quiet. */
function isQuietNow(
  deps: CampaignPushDependencies,
  { market }: CallContext,
  at: Temporal.Instant,
): boolean {
  const quiet = deps.policy.marketingQuietHours(market);
  return quiet === null || isQuietTime(at, deps.policy.marketTimezone(market), quiet);
}

/** Those of these customers with a device that is still kept. Whose session it was is not asked. */
export async function customersWithDevices(
  deps: CampaignPushDependencies,
  context: CallContext,
  accountIds: readonly Id<'Account'>[],
): Promise<ReadonlySet<Id<'Account'>>> {
  const { market } = context;
  const read = await deps.unitOfWork.run<ReadonlySet<Id<'Account'>>, never>(
    market,
    async () =>
      ok(
        await deps.customerDevices.accountsWithDevices(
          market,
          accountIds,
          customerPushEdge(deps.clock),
        ),
      ),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('campaign-push: the devices could not be read');
  return read.value;
}

interface Target {
  readonly device: CustomerPushDevice;
  readonly subscription: PushSubscriptionData;
}

/** Null: the consent could not be read. */
async function consentOf(
  deps: CampaignPushDependencies,
  context: CallContext,
  push: CampaignPush,
  accountId: Id<'Account'>,
): Promise<boolean | null> {
  const consent = await deps.legal.marketingPushConsentOf(context, accountId, push.kind);
  if (!consent.ok) unavailable(context, 'consent');
  return consent.ok ? consent.value.granted : null;
}

/** Nothing left yet, so the campaign waits and the customer keeps their turn. */
function unavailable({ market, correlationId }: CallContext, what: 'consent' | 'sessions'): void {
  logger.warn({
    msg: 'notifications.campaign-push.unavailable',
    what,
    marketId: market.marketId,
    correlationId,
  });
}

/**
 * The customer's devices that may be sent to now; the others are deleted. Null: nobody could say
 * which sessions were ended.
 */
async function targetsOf(
  deps: CampaignPushDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<readonly Target[] | null> {
  const { market } = context;
  const read = await deps.unitOfWork.run<readonly CustomerPushDevice[], never>(
    market,
    async () =>
      ok(await deps.customerDevices.ofAccount(market, accountId, customerPushEdge(deps.clock))),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('campaign-push: the devices could not be read');
  if (read.value.length === 0) return [];
  // A phone that was signed out, also from another device, gets nothing more.
  const allowed = await deps.identity.customerPushSessions(
    context,
    read.value.map(({ sessionId }) => ({ accountId, sessionId })),
  );
  if (!allowed.ok) {
    unavailable(context, 'sessions');
    return null;
  }
  const targets: Target[] = [];
  const over: CustomerPushDevice[] = [];
  for (const device of read.value) {
    const subscription = allowed.value.has(device.sessionId)
      ? await deps.sealer.open(market, accountId, device.sealed)
      : null;
    if (subscription === null) over.push(device);
    else targets.push({ device, subscription });
  }
  await forget(deps, context, over);
  return targets;
}

async function forget(
  deps: CampaignPushDependencies,
  { market }: CallContext,
  devices: readonly CustomerPushDevice[],
): Promise<void> {
  if (devices.length === 0) return;
  await deps.unitOfWork.run<number, never>(market, async () =>
    ok(await deps.customerDevices.removeSeen(market, devices)),
  );
}

/**
 * Sends to every device of one customer, as one marketing message of their week, in their language
 * when the notification is written in it. System actor only.
 */
export async function sendCampaignPush(
  deps: CampaignPushDependencies,
  context: CallContext,
  push: CampaignPush,
  accountId: Id<'Account'>,
): Promise<CampaignPushOutcome> {
  const { market } = context;
  const granted = await consentOf(deps, context, push, accountId);
  if (granted === null) return 'held';
  if (!granted) return 'no-consent';
  const { senderReady, quiet } = await campaignPushReadiness(deps, context, deps.clock.now());
  if (!senderReady || quiet) return 'held';

  const targets = await targetsOf(deps, context, accountId);
  if (targets === null) return 'held';
  if (targets.length === 0) return 'no-address';
  const chosen = await buyerLanguage(deps, context, accountId);
  const language =
    chosen !== undefined && Object.hasOwn(push.texts, chosen.language)
      ? chosen.language
      : push.defaultLanguage;
  const text = push.texts[language];
  if (text === undefined) throw new Error('campaign push without a text in the default language');
  const message: CampaignPushMessage = {
    v: 1,
    kind: 'campaign',
    title: text.title,
    body: text.body,
    path: push.path,
    language,
  };

  // Again: the reads above take time, and the customer may have said stop meanwhile, an admin may have
  // withdrawn the legal answer, or the quiet hours may have begun. One instant for the check and for how long it is kept: a second look at
  // the clock could fall into the quiet hours and keep it until the next evening.
  const still = await consentOf(deps, context, push, accountId);
  if (still === null) return 'held';
  if (!still) return 'no-consent';
  if ((await publicKeyOf(deps, context)) === null) return 'held';
  const now = deps.clock.now();
  if (isQuietNow(deps, context, now)) return 'held';
  const delivery = deliveryOf(deps, context, push, now);
  // Last, so a notification skipped for another reason never uses up one of the two a week.
  const slot = await takeMarketingMailSlot(deps, context, accountId);
  if (slot === null) return 'weekly-limit';
  const outcomes = await Promise.all(
    targets.map(({ subscription }) => deps.push.send(subscription, message, delivery)),
  );
  const outcome = outcomeOf(outcomes);
  if (outcome === 'no-address' || outcome === 'refused') {
    await giveMarketingMailSlotBack(deps, context, accountId, slot);
  }
  const gone = targets.filter((_target, index) => outcomes[index] === 'gone');
  try {
    await forget(
      deps,
      context,
      gone.map(({ device }) => device),
    );
  } catch (error) {
    // What was sent is sent: the next send finds the device gone again.
    logger.warn({
      msg: 'notifications.campaign-push.forget-failed',
      marketId: market.marketId,
      correlationId: context.correlationId,
      cause: error instanceof Error ? error.name : 'unknown',
    });
  }
  return outcome;
}

/** One device that took it is enough; one that may have taken it is never sent to again. */
function outcomeOf(outcomes: readonly PushOutcome[]): CampaignPushOutcome {
  if (outcomes.includes('sent')) return 'sent';
  if (outcomes.includes('failed')) return 'unknown';
  return outcomes.includes('refused') ? 'refused' : 'no-address';
}

/** Kept for a device that is off, but never into the quiet hours or past the campaign. */
function deliveryOf(
  deps: CampaignPushDependencies,
  { market }: CallContext,
  push: CampaignPush,
  now: Temporal.Instant,
): PushDelivery {
  const quiet = deps.policy.marketingQuietHours(market);
  const quietStart =
    quiet === null ? now : nextQuietStart(now, deps.policy.marketTimezone(market), quiet);
  return {
    ttlSeconds: keptSeconds(now, [quietStart, push.expiresAt]),
    // The 32 characters a topic may have: only this notification replaces itself.
    topic: push.id.replaceAll('-', ''),
    urgency: 'normal',
  };
}

/**
 * Emails the texts of every language to the calling admin's own confirmed address. No customer, so
 * no consent, weekly limit or quiet hours.
 */
export async function sendCampaignPushSample(
  deps: CampaignPushDependencies,
  context: CallContext,
  push: CampaignPush,
  pageUrl: string,
): Promise<CampaignPushSampleOutcome> {
  const { market } = context;
  const to = await deps.identity.ownAdminEmail(context);
  if (!to.ok || to.value === null) return 'no-address';
  for (const [language, { title, body }] of Object.entries(push.texts)) {
    const mail = renderTemplate('campaign-push-sample', deps.policy.defaultLocale(market), {
      language,
      title,
      body,
      pageUrl,
    });
    try {
      await deps.mail.send({
        mail: 'notifications.campaign-push-sample',
        to: to.value,
        from: deps.policy.mailSender(market),
        subject: mail.subject,
        text: mail.text,
        family: mail.family,
        marketId: market.marketId,
      });
    } catch (error) {
      if (error instanceof MailSendError) return 'not-sent';
      throw error;
    }
  }
  return 'sent';
}
