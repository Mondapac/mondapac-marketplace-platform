import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  MarketContext,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { MailBlocks, MailBlockReason, MailToCheck } from '../../../platform/mail/mail-blocks';
import { MailSendError, type MailTransport } from '../../../platform/mail/mail-transport';
import {
  isAwaitedMail,
  isOfferingMail,
  mailRecipientOf,
} from '../../../platform/mail/texts/mail-registry';
import type { HostedMarketContexts } from '../../../platform/languages/hosted-market-contexts';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { IdentityFacade } from '../../identity';
import { EmailSendingTested, MailBlockLookedUp, MailBlockReleased } from '../domain/audit';
import {
  ADMIN_MAIL_DELIVERY_PROBLEM,
  ADMIN_NOTICES_PER_MARKET,
  type MailDeliveryProblem,
} from '../domain/in-app-notice';
import { stoppingBlock, type MailNeed, type OpenMailBlock } from '../domain/mail-block';
import { emailSendingTestMail } from './admin-mails';
import { readMailEvent, type MailEventIgnored } from './mail-event';
import { editorOf } from './mail-text-editing';
import type { InAppNoticeRepository } from './ports/in-app-notice.repository';
import type { MailAddressMarks, MailBlockRepository } from './ports/mail-block.repository';
import type { MailDeliveryLimits } from './ports/mail-delivery-limits';
import type { MailEventSource } from './ports/mail-event-source';
import type { NotificationsPolicy } from './ports/notifications-policy';

// Email through Amazon SES (Connections PR 9): what Amazon tells of a bounce or a complaint, which
// addresses get no mail because of it, and the admin's page Settings > Email sending. Nothing here
// logs, audits or answers an address: the store holds one-way marks only.

export interface MailDeliveryDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly blocks: MailBlockRepository;
  readonly marks: MailAddressMarks;
  readonly events: MailEventSource;
  /** The account and the configuration set whose events are ours; null: not set up on this server. */
  readonly origin: { readonly accountId: string; readonly configurationSet: string } | null;
  readonly limits: MailDeliveryLimits;
  readonly notices: InAppNoticeRepository;
  readonly identity: Pick<IdentityFacade, 'ownAdminEmail'>;
  readonly transport: MailTransport;
  readonly policy: Pick<NotificationsPolicy, 'mailSender'>;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

const logger = new Logger('MailDelivery');

/** What a mail is to the one who gets it. */
export const needOf = ({ mail, family }: Pick<MailToCheck, 'mail' | 'family'>): MailNeed => {
  if (isOfferingMail(mail, family)) return 'offer';
  const toStaff = ['admin', 'support'].includes(mailRecipientOf(mail));
  return isAwaitedMail(mail) || toStaff ? 'awaited' : 'ordinary';
};

/** `platform/mail`'s question before each mail through Amazon SES, in a short read of its own. */
export class NotificationsMailBlocks implements MailBlocks {
  constructor(
    private readonly deps: Pick<
      MailDeliveryDependencies,
      'unitOfWork' | 'blocks' | 'marks' | 'clock'
    > & { readonly hosted: Pick<HostedMarketContexts, 'all'> },
  ) {}

  async stopping(mail: MailToCheck): Promise<MailBlockReason | null> {
    const { hosted, marks, blocks, unitOfWork, clock } = this.deps;
    const market = hosted.all().find(({ marketId }) => marketId === mail.marketId);
    if (market === undefined) throw new Error('The Market of this mail is not hosted here');
    const read = await unitOfWork.run(
      market,
      async () => ok(await blocks.open(market, marks.all(market, mail.to))),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('The blocked addresses could not be read');
    return stoppingBlock(needOf(mail), read.value, clock.now());
  }
}

export type MailEventFailure =
  | { readonly code: 'notifications.mail-event-invalid' }
  /** Amazon tries again. */
  | { readonly code: 'notifications.mail-event-unavailable' };

/** What became of an accepted message, for the log. */
export type MailEventOutcome =
  MailBlockReason | 'known' | 'account-list' | 'subscribed' | 'events-stopped' | MailEventIgnored;

/** Tells the admins, once an hour for each problem. */
async function tell(
  deps: MailDeliveryDependencies,
  market: MarketContext,
  problem: MailDeliveryProblem,
): Promise<void> {
  if (!(await deps.limits.isFirstOfHour(market, problem))) return;
  await deps.unitOfWork.run(market, async () => {
    await deps.notices.add(market, [
      {
        id: deps.ids.next<'InAppNotice'>(),
        owner: { audience: 'admin' },
        kind: ADMIN_MAIL_DELIVERY_PROBLEM,
        params: { problem },
        createdAt: deps.clock.now(),
      },
    ]);
    await deps.notices.trim(
      market,
      { audience: 'admin' },
      ADMIN_NOTICES_PER_MARKET,
      ADMIN_MAIL_DELIVERY_PROBLEM,
    );
    return ok(null);
  });
}

const earlier = (a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant =>
  a.epochMilliseconds < b.epochMilliseconds ? a : b;

/**
 * One request of Amazon SNS. The caller is proven by the signature that `events` checks before
 * anything is read or stored. A message that is genuine and changes nothing is accepted, so that Amazon
 * does not bring it again; one that could not be checked or stored is refused as "try again".
 */
export async function receiveMailEvent(
  deps: MailDeliveryDependencies,
  context: CallContext,
  { body }: { readonly body: Uint8Array },
): Promise<Result<MailEventOutcome, MailEventFailure>> {
  const { market } = context;
  const { origin, events } = deps;
  const message = await events.verify(body);
  if (message === 'invalid') return err({ code: 'notifications.mail-event-invalid' });
  if (message === 'unavailable' || origin === null) {
    return err({ code: 'notifications.mail-event-unavailable' });
  }
  if (message.type === 'SubscriptionConfirmation') {
    return (await events.confirm(message.token))
      ? ok('subscribed')
      : err({ code: 'notifications.mail-event-unavailable' });
  }
  if (message.type === 'UnsubscribeConfirmation') {
    await tell(deps, market, 'events-stopped');
    return ok('events-stopped');
  }
  const event = readMailEvent(message.text, { ...origin, marketId: market.marketId });
  if (event.kind === 'ignored') return ok(event.why);
  if (event.kind === 'account-list') {
    await tell(deps, market, 'account-list');
    return ok('account-list');
  }
  const mark = deps.marks.current(market, event.address);
  if (mark === null) return err({ code: 'notifications.mail-event-unavailable' });
  const now = deps.clock.now();
  const recorded = await deps.unitOfWork.run<boolean, never>(market, async () =>
    ok(
      await deps.blocks.record(market, {
        id: deps.ids.next<'MailBlock'>(),
        ...{ mark, reason: event.reason, sentAt: event.sentAt, now },
        // When Amazon signed it, never what a receiving mail server wrote, and never the future.
        eventAt: earlier(message.at, now),
      }),
    ),
  );
  if (!recorded.ok) return err({ code: 'notifications.mail-event-unavailable' });
  if (!recorded.value) return ok('known');
  if (event.toStaff) await tell(deps, market, 'staff-address');
  return ok(event.reason);
}

export type MailBlockFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** This server has no key for the marks, so it knows no blocked address. */
  | { readonly code: 'notifications.mail-blocks-unavailable' }
  | { readonly code: 'notifications.mail-delivery-limit'; readonly retryAt: Temporal.Instant };

export interface MailBlockView {
  readonly blocks: readonly OpenMailBlock[];
}

/** Read strictly enough to find a typing mistake; what is stored was an address our mail went to. */
const TYPED_ADDRESS = /^[^\s@,;<>"]{1,64}@[^\s@,;<>"]{1,190}$/u;

async function blockedAddress(
  deps: MailDeliveryDependencies,
  context: CallContext,
  address: unknown,
  take: 'lookUp' | 'release',
): Promise<
  Result<
    {
      readonly by: Id<'Account'>;
      readonly marks: ReturnType<MailAddressMarks['all']>;
    },
    MailBlockFailure
  >
> {
  const { market } = context;
  const by = editorOf(context);
  if (by === null) return err({ code: 'access.denied' });
  const typed = typeof address === 'string' ? address.trim() : '';
  if (!TYPED_ADDRESS.test(typed)) {
    return err({ code: 'validation.failed', fields: [{ path: 'address', code: 'format' }] });
  }
  const marks = deps.marks.all(market, typed);
  if (marks.length === 0) return err({ code: 'notifications.mail-blocks-unavailable' });
  const wait = await deps.limits[take](market, by);
  return wait === null ? ok({ by, marks }) : err(limited(deps, wait));
}

const limited = (deps: MailDeliveryDependencies, seconds: number) => ({
  code: 'notifications.mail-delivery-limit' as const,
  retryAt: deps.clock.now().add({ seconds }),
});

/** What stands against one address; the audit row says that somebody asked, never for whom. */
export async function findMailBlock(
  deps: MailDeliveryDependencies,
  context: CallContext,
  { address }: { readonly address?: unknown },
): Promise<Result<MailBlockView, MailBlockFailure>> {
  const { market } = context;
  const asked = await blockedAddress(deps, context, address, 'lookUp');
  if (!asked.ok) return asked;
  return deps.unitOfWork.run<MailBlockView, MailBlockFailure>(market, async () => {
    const blocks = await deps.blocks.open(market, asked.value.marks);
    await deps.audit.record(
      context,
      MailBlockLookedUp.entry(deps.ids.next<'MailBlock'>(), {
        after: { blocked: blocks.length > 0 },
      }),
    );
    return ok({ blocks });
  });
}

/** Lets mail go to an address again, whatever stopped it. */
export async function releaseMailBlock(
  deps: MailDeliveryDependencies,
  context: CallContext,
  { address }: { readonly address?: unknown },
): Promise<Result<{ readonly released: boolean }, MailBlockFailure>> {
  const { market } = context;
  const asked = await blockedAddress(deps, context, address, 'release');
  if (!asked.ok) return asked;
  const { marks, by } = asked.value;
  return deps.unitOfWork.run<{ readonly released: boolean }, MailBlockFailure>(market, async () => {
    const blocks = await deps.blocks.release(market, marks, by, deps.clock.now());
    // Also when it found nothing: the answer tells whether the address was blocked.
    await deps.audit.record(
      context,
      MailBlockReleased.entry(deps.ids.next<'MailBlock'>(), { after: { blocks } }),
    );
    return ok({ released: blocks > 0 });
  });
}

export type EmailSendingTestFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'notifications.mail-text-test-no-address' }
  | { readonly code: 'notifications.mail-delivery-limit'; readonly retryAt: Temporal.Instant };

/**
 * `sent`: Amazon accepted it. `not-set-up`: the key, the sender domain or the account does not allow it
 * yet. `refused`: Amazon does not take this mail. `blocked`: the admin's own address bounced before.
 */
export type EmailSendingTestOutcome =
  'sent' | 'not-set-up' | 'refused' | 'blocked' | 'not-reached' | 'unknown';

const TEST_OUTCOME = {
  'mail.transport-unconfigured': 'not-set-up',
  'mail.transport-refused': 'refused',
  'mail.transport-unreachable': 'not-reached',
  'mail.transport-timeout': 'unknown',
  'mail.recipient-blocked': 'blocked',
} as const satisfies Record<MailSendError['code'], EmailSendingTestOutcome>;

/**
 * Sends one mail through Amazon SES to the calling admin's own confirmed address, also while the switch
 * is off: this is how the set-up is tried before it counts. Counted and audited before it leaves.
 */
export async function testEmailSending(
  deps: MailDeliveryDependencies,
  context: CallContext,
): Promise<Result<{ readonly outcome: EmailSendingTestOutcome }, EmailSendingTestFailure>> {
  const { market } = context;
  const by = editorOf(context);
  if (by === null) return err({ code: 'access.denied' });
  const to = await deps.identity.ownAdminEmail(context);
  if (!to.ok) return err({ code: 'access.denied' });
  if (to.value === null) return err({ code: 'notifications.mail-text-test-no-address' });
  const wait = await deps.limits.test(market, by);
  if (wait !== null) return err(limited(deps, wait));
  const recorded = await deps.unitOfWork.run<null, EmailSendingTestFailure>(market, async () => {
    await deps.audit.record(
      context,
      EmailSendingTested.entry(deps.ids.next<'EmailSendingTest'>(), {}),
    );
    return ok(null);
  });
  if (!recorded.ok) return recorded;
  let outcome: EmailSendingTestOutcome = 'sent';
  try {
    await deps.transport.send({
      ...emailSendingTestMail(market.marketId),
      to: to.value,
      from: deps.policy.mailSender(market),
      marketId: market.marketId,
      whenBlocked: 'fail',
      route: 'amazon-ses',
    });
  } catch (error) {
    if (!(error instanceof MailSendError)) throw error;
    outcome = TEST_OUTCOME[error.code];
  }
  logger.log({
    msg: 'notifications.email-sending-test',
    outcome,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  return ok({ outcome });
}
