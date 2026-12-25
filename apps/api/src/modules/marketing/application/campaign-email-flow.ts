import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { MARKETING_CAMPAIGN_EMAIL_STEP_UP } from '../contracts/step-up';
import type {
  CampaignMail,
  CampaignMailReadiness,
  CampaignMailSender,
} from '../contracts/campaign-mail';
import type { CampaignPush, CampaignPushSender } from '../contracts/campaign-push';
import {
  auditEmailOf,
  CampaignEmailApproved,
  CampaignEmailCreated,
  CampaignEmailDeleted,
  CampaignEmailEdited,
  CampaignEmailSampleSent,
  CampaignEmailScheduled,
  CampaignEmailStopped,
  CampaignEmailUnscheduled,
} from '../domain/audit';
import { campaignStateOf, type CampaignRecord } from '../domain/campaign';
import {
  APPROVAL_WINDOW_DAYS,
  audienceLimitOf,
  blockersOf,
  emailProofSubject,
  mayApprove,
  MAX_EMAILS_PER_CAMPAIGN,
  needsApproval,
  noRecipients,
  parseEmailTerms,
  parseSendAt,
  sameTerms,
  sendByOf,
  type CampaignEmailChannel,
  type CampaignEmailRecord,
  type CampaignEmailTerms,
  type EmailBlocker,
  type MailTerms,
  type PushTerms,
  type RecipientCounts,
} from '../domain/campaign-email';
import type { CampaignLinkRecord } from '../domain/campaign-link';
import type { CampaignLinkDependencies } from './campaign-link-flow';
import { composeEmailText, layoutIssues } from './campaign-email-text';
import type { MarketingFailure } from './failures';
import type { CampaignEmailRepository } from './ports/campaign-email.repository';
import type { EmailSampleLimit } from './ports/email-sample-limit';
import type { CampaignEmailSettings } from './ports/marketing-policy';
import type { TextLanguages } from './ports/text-languages';
import { campaignIdOf, invalid, opened, spendProof, versionOf } from './shared';

// The emails of a campaign as an admin manages them (marketing plan PR 5.3): write, count, try,
// schedule, approve, stop. The job sends them (campaign-email-send-flow.ts). An admin sees numbers,
// never an account or an address. A phone notification (PR 5.5) is the same record with the channel
// `push`: only its texts, its audience, its mode and its sender differ.

export interface CampaignEmailDependencies extends CampaignLinkDependencies {
  readonly emails: CampaignEmailRepository;
  readonly mail: CampaignMailSender;
  readonly push: CampaignPushSender;
  readonly languages: TextLanguages;
  readonly sampleLimit: EmailSampleLimit;
}

/** How long after an end the job writes the final counts: a send under way has settled by then. */
export const SETTLE_MINUTES = 5;

export interface CampaignEmailView {
  readonly email: CampaignEmailRecord;
  readonly recipients: RecipientCounts;
  /** What keeps it from being scheduled or approved; empty for one that is neither. */
  readonly blockers: readonly EmailBlocker[];
  /** Whether the caller may be its second person. */
  readonly approvable: boolean;
}

export interface CampaignEmailsView {
  readonly mode: CampaignEmailSettings['mode'];
  readonly pushMode: CampaignEmailSettings['pushMode'];
  /** The languages the texts may be written in, the default first. */
  readonly languages: readonly string[];
  readonly approvalAbove: number | null;
  readonly holdOutBps: number;
  /** Whether opens of the button's link are counted in this Market. */
  readonly linkCounting: boolean;
  readonly emails: readonly CampaignEmailView[];
}

const changed: MarketingFailure = { code: 'marketing.changed' };
const wrongState: MarketingFailure = { code: 'marketing.invalid-state' };
const notFound: MarketingFailure = { code: 'marketing.not-found' };

function emailIdOf(raw: unknown): Result<Id<'CampaignEmail'>, MarketingFailure> {
  const id = typeof raw === 'string' ? parseId<'CampaignEmail'>(raw) : null;
  return id !== null && id.ok ? ok(id.value) : err(notFound);
}

/** The mode of a channel; a Market that configures none sends nothing. */
export const modeOf = (
  settings: CampaignEmailSettings | null,
  channel: CampaignEmailChannel,
): CampaignEmailSettings['mode'] =>
  (channel === 'push' ? settings?.pushMode : settings?.mode) ?? 'off';

/** Whether the channel's sender could send at an instant; null when it cannot be said. */
export const readinessOf = (
  deps: Pick<CampaignEmailDependencies, 'mail' | 'push'>,
  context: CallContext,
  channel: CampaignEmailChannel,
  at: Temporal.Instant,
): Promise<CampaignMailReadiness | null> =>
  (channel === 'push' ? deps.push : deps.mail).readiness(context, at);

/** The page of the buyer site that the button or a tap opens; storefront counts the visit. */
const linkPathOf = (link: Pick<CampaignLinkRecord, 'slug'>): string => `/go/${link.slug}`;

/** The notification of every language, for the campaign's own link and as long as it runs. */
export const campaignPushOf = (
  email: Pick<CampaignEmailRecord, 'id' | 'kind'> & PushTerms,
  link: Pick<CampaignLinkRecord, 'slug'>,
  campaign: Pick<CampaignRecord, 'endsAt'>,
  defaultLanguage: string,
): CampaignPush => ({
  id: email.id,
  kind: email.kind,
  texts: email.texts,
  defaultLanguage,
  path: linkPathOf(link),
  expiresAt: campaign.endsAt,
});

/** The mail of every language, with the button on the campaign's own link. */
export function campaignMailOf(
  email: Pick<CampaignEmailRecord, 'kind'> & MailTerms,
  link: Pick<CampaignLinkRecord, 'slug'>,
  linkOrigin: string,
  defaultLanguage: string,
): CampaignMail {
  const url = `${linkOrigin}${linkPathOf(link)}`;
  return {
    kind: email.kind,
    defaultLanguage,
    texts: Object.fromEntries(
      Object.entries(email.texts).map(([language, texts]) => [
        language,
        { subject: texts.subject, text: composeEmailText(texts, url) },
      ]),
    ),
  };
}

export interface EmailWithSurroundings {
  readonly email: CampaignEmailRecord;
  readonly campaign: CampaignRecord;
  readonly link: CampaignLinkRecord | null;
}

/** The email with its campaign and link. Inside a unit. */
export async function emailWithSurroundings(
  deps: Pick<CampaignEmailDependencies, 'emails' | 'campaigns' | 'links'>,
  context: CallContext,
  id: Id<'CampaignEmail'>,
): Promise<EmailWithSurroundings | null> {
  const { market } = context;
  const email = await deps.emails.find(market, id);
  if (email === null) return null;
  const campaign = await deps.campaigns.find(market, email.campaignId);
  if (campaign === null) return null;
  return { email, campaign, link: await deps.links.findLink(market, email.linkId) };
}

/** The emails of one campaign, what became of them and what each still needs. */
export async function viewCampaignEmails(
  deps: CampaignEmailDependencies,
  context: CallContext,
  input: { readonly campaignId?: unknown },
): Promise<Result<CampaignEmailsView, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const id = campaignIdOf(input.campaignId);
  if (!id.ok) return id;
  const { market } = context;
  const { settings, accountId } = open.value;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<
    {
      readonly campaign: CampaignRecord;
      readonly emails: readonly CampaignEmailRecord[];
      readonly links: ReadonlyMap<string, CampaignLinkRecord>;
      readonly counts: ReadonlyMap<Id<'CampaignEmail'>, RecipientCounts>;
    },
    MarketingFailure
  >(
    market,
    async () => {
      const campaign = await deps.campaigns.find(market, id.value);
      if (campaign === null) return err(notFound);
      const emails = await deps.emails.ofCampaign(market, id.value);
      const links = await deps.links.linksOf(market, id.value);
      const live = emails.filter((email) => email.startedAt !== null && email.results === null);
      const counts = await deps.emails.countRecipients(
        market,
        live.map((email) => email.id),
      );
      return ok({
        campaign,
        emails,
        links: new Map(links.map(({ link }) => [link.id, link])),
        counts,
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { campaign, emails, links, counts } = read.value;
  const [languages, mail, push] = await Promise.all([
    deps.languages.writable(context),
    readinessOf(deps, context, 'email', now),
    readinessOf(deps, context, 'push', now),
  ]);
  return ok({
    mode: modeOf(settings.campaignEmails, 'email'),
    pushMode: modeOf(settings.campaignEmails, 'push'),
    languages,
    approvalAbove: settings.campaignEmails?.approvalAbove ?? null,
    holdOutBps: settings.campaignEmails?.holdOutBps ?? 0,
    linkCounting: settings.campaignLinks,
    emails: emails.map((email) => {
      const waits = email.status === 'AWAITING_APPROVAL';
      return {
        email,
        recipients: email.results ?? counts.get(email.id) ?? noRecipients(),
        blockers:
          waits || email.status === 'DRAFT'
            ? blockersOf(
                email,
                {
                  mode: modeOf(settings.campaignEmails, email.channel),
                  senderReady: (email.channel === 'push' ? push : mail)?.senderReady === true,
                  campaign,
                  link: links.get(email.linkId) ?? null,
                  now,
                },
                waits,
              )
            : [],
        approvable: waits && mayApprove(email, accountId),
      };
    }),
  });
}

export interface EmailTermsInput {
  /** `email` when absent. */
  readonly channel?: unknown;
  readonly kind?: unknown;
  readonly texts?: unknown;
  readonly linkId?: unknown;
  readonly groupId?: unknown;
}

/** The terms as they may be stored: the right shape, and texts the mail layout keeps as written. */
async function termsOf(
  deps: CampaignEmailDependencies,
  context: CallContext,
  input: EmailTermsInput,
): Promise<Result<CampaignEmailTerms, MarketingFailure>> {
  const parsed = parseEmailTerms(input, await deps.languages.writable(context));
  if (!parsed.ok) return invalid(parsed.error);
  if (parsed.value.channel === 'push') return ok(parsed.value);
  const issues = Object.entries(parsed.value.texts).flatMap(([language, texts]) =>
    layoutIssues(texts, `texts.${language}`),
  );
  return issues.length > 0 ? invalid(issues) : ok(parsed.value);
}

/** Whether the button's link is one of the campaign's. Inside a unit. */
async function ownLink(
  deps: CampaignEmailDependencies,
  context: CallContext,
  campaignId: Id<'Campaign'>,
  linkId: Id<'CampaignLink'>,
): Promise<boolean> {
  return (await deps.links.findLink(context.market, linkId))?.campaignId === campaignId;
}

const otherChannel = invalid([{ path: 'channel', code: 'value' }]);
const noSuchLink = invalid([{ path: 'linkId', code: 'not-found' }]);

/** Writes a draft. The job counts its recipients within a minute or two. */
export async function createCampaignEmail(
  deps: CampaignEmailDependencies,
  context: CallContext,
  input: EmailTermsInput & { readonly campaignId?: unknown },
): Promise<Result<CampaignEmailRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const campaignId = campaignIdOf(input.campaignId);
  if (!campaignId.ok) return campaignId;
  const terms = await termsOf(deps, context, input);
  if (!terms.ok) return terms;
  const now = deps.clock.now();
  const { accountId } = open.value;
  const email: CampaignEmailRecord = {
    ...terms.value,
    id: deps.ids.next<'CampaignEmail'>(),
    campaignId: campaignId.value,
    status: 'DRAFT',
    version: 1,
    contentVersion: 1,
    count: null,
    sample: null,
    sendAt: null,
    sendBy: null,
    audienceLimit: null,
    lastEditedByAccountId: accountId,
    scheduledByAccountId: null,
    approvedByAccountId: null,
    startedAt: null,
    finishedAt: null,
    halt: null,
    cursor: null,
    progressAt: null,
    results: null,
    nextWorkAt: now,
    createdByAccountId: accountId,
    createdAt: now,
    updatedAt: now,
  };
  const { market } = context;
  return deps.unitOfWork.run<CampaignEmailRecord, MarketingFailure>(market, async () => {
    const campaign = await deps.campaigns.find(market, email.campaignId);
    if (campaign === null) return err(notFound);
    if (campaignStateOf(campaign, now) === 'ENDED') return err(wrongState);
    if (!(await ownLink(deps, context, email.campaignId, email.linkId))) return noSuchLink;
    const there = await deps.emails.ofCampaign(market, email.campaignId);
    if (there.length >= MAX_EMAILS_PER_CAMPAIGN) return invalid([{ path: '', code: 'too-many' }]);
    await deps.emails.insert(market, email);
    await deps.audit.record(
      context,
      CampaignEmailCreated.entry(email.id, { after: auditEmailOf(email) }),
    );
    return ok(email);
  });
}

export interface EmailTargetInput {
  readonly emailId?: unknown;
  readonly expectedVersion?: unknown;
}

/** The email at the version the caller read, or why there is none. Inside a unit. */
async function emailAt(
  deps: CampaignEmailDependencies,
  context: CallContext,
  id: Id<'CampaignEmail'>,
  version: number,
): Promise<Result<EmailWithSurroundings, MarketingFailure>> {
  const found = await emailWithSurroundings(deps, context, id);
  if (found === null) return err(notFound);
  return found.email.version === version ? ok(found) : err(changed);
}

interface Target {
  readonly id: Id<'CampaignEmail'>;
  readonly version: number;
}

function emailTargetOf(input: EmailTargetInput): Result<Target, MarketingFailure> {
  const id = emailIdOf(input.emailId);
  if (!id.ok) return id;
  const version = versionOf(input.expectedVersion);
  return version.ok ? ok({ id: id.value, version: version.value }) : version;
}

/** Changes a draft. Its count and its sample were of other content, so both start again. */
export async function editCampaignEmail(
  deps: CampaignEmailDependencies,
  context: CallContext,
  input: EmailTargetInput & EmailTermsInput,
): Promise<Result<CampaignEmailRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const target = emailTargetOf(input);
  if (!target.ok) return target;
  const terms = await termsOf(deps, context, input);
  if (!terms.ok) return terms;
  const { market } = context;
  return deps.unitOfWork.run<CampaignEmailRecord, MarketingFailure>(market, async () => {
    const found = await emailAt(deps, context, target.value.id, target.value.version);
    if (!found.ok) return found;
    const { email } = found.value;
    if (email.status !== 'DRAFT') return err(wrongState);
    if (email.channel !== terms.value.channel) return otherChannel;
    if (sameTerms(email, terms.value)) return ok(email);
    if (!(await ownLink(deps, context, email.campaignId, terms.value.linkId))) return noSuchLink;
    const now = deps.clock.now();
    const after: CampaignEmailRecord = {
      ...email,
      ...terms.value,
      version: email.version + 1,
      contentVersion: email.contentVersion + 1,
      count: null,
      sample: null,
      halt: null,
      lastEditedByAccountId: open.value.accountId,
      nextWorkAt: now,
      updatedAt: now,
    };
    if (!(await deps.emails.update(market, after))) return err(changed);
    await deps.audit.record(
      context,
      CampaignEmailEdited.entry(after.id, {
        before: auditEmailOf(email),
        after: auditEmailOf(after),
      }),
    );
    return ok(after);
  });
}

/** Deletes a draft. An email that was sent stays with its counts. */
export async function deleteCampaignEmail(
  deps: CampaignEmailDependencies,
  context: CallContext,
  input: EmailTargetInput,
): Promise<Result<{ readonly id: Id<'CampaignEmail'> }, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const target = emailTargetOf(input);
  if (!target.ok) return target;
  const { market } = context;
  const { id, version } = target.value;
  return deps.unitOfWork.run<{ readonly id: Id<'CampaignEmail'> }, MarketingFailure>(
    market,
    async () => {
      const found = await emailAt(deps, context, id, version);
      if (!found.ok) return found;
      if (found.value.email.status !== 'DRAFT') return err(wrongState);
      if (!(await deps.emails.deleteDraft(market, id, version))) return err(changed);
      await deps.audit.record(
        context,
        CampaignEmailDeleted.entry(id, { before: auditEmailOf(found.value.email) }),
      );
      return ok({ id });
    },
  );
}

/** Asks for a fresh count of a draft's recipients; the job answers within a minute or two. */
export async function countCampaignEmail(
  deps: CampaignEmailDependencies,
  context: CallContext,
  input: EmailTargetInput,
): Promise<Result<{ readonly id: Id<'CampaignEmail'> }, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const target = emailTargetOf(input);
  if (!target.ok) return target;
  const { id, version } = target.value;
  return deps.unitOfWork.run<{ readonly id: Id<'CampaignEmail'> }, MarketingFailure>(
    context.market,
    async () => {
      const found = await emailAt(deps, context, id, version);
      if (!found.ok) return found;
      if (found.value.email.status !== 'DRAFT') return err(wrongState);
      const asked = await deps.emails.askCount(context.market, id, version, deps.clock.now());
      return asked ? ok({ id }) : err(changed);
    },
  );
}

const notReady = (reasons: readonly EmailBlocker[]) =>
  err({ code: 'marketing.email-not-ready', reasons } as const);

/**
 * Sends a draft, in every language it is written in, to the calling admin's own address. It is
 * marked as a test and its unsubscribe link does nothing; the texts of a notification come as a mail. Needed before the email is scheduled.
 */
export async function sendCampaignEmailSample(
  deps: CampaignEmailDependencies,
  context: CallContext,
  input: EmailTargetInput,
): Promise<Result<{ readonly id: Id<'CampaignEmail'> }, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const target = emailTargetOf(input);
  if (!target.ok) return target;
  const { market } = context;
  const { id, version } = target.value;
  const read = await deps.unitOfWork.run<EmailWithSurroundings, MarketingFailure>(
    market,
    () => emailAt(deps, context, id, version),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { email, campaign, link } = read.value;
  if (email.status !== 'DRAFT') return err(wrongState);
  const emails = open.value.settings.campaignEmails;
  if (emails === null || modeOf(emails, email.channel) === 'off') return notReady(['switched-off']);
  if (link === null || !link.active) return notReady(['link-off']);
  const readiness = await readinessOf(deps, context, email.channel, deps.clock.now());
  if (readiness?.senderReady !== true) return notReady(['sender-unconfigured']);
  if (!(await deps.sampleLimit.take(market, open.value.accountId))) {
    return err({ code: 'marketing.too-many-samples' });
  }
  const [language] = await deps.languages.writable(context);
  const { linkOrigin } = emails;
  const sent =
    email.channel === 'push'
      ? await deps.push.sendSample(
          context,
          campaignPushOf(email, link, campaign, language ?? ''),
          `${linkOrigin}${linkPathOf(link)}`,
        )
      : await deps.mail.sendSample(
          context,
          campaignMailOf(email, link, linkOrigin, language ?? ''),
        );
  if (sent === 'no-address') return err({ code: 'marketing.sample-no-address' });
  if (sent !== 'sent') return err({ code: 'marketing.sample-not-sent' });
  return deps.unitOfWork.run<{ readonly id: Id<'CampaignEmail'> }, MarketingFailure>(
    market,
    async () => {
      const sample = {
        contentVersion: email.contentVersion,
        linkPath: link.path,
        at: deps.clock.now(),
      };
      if (!(await deps.emails.saveSample(market, id, sample))) return err(changed);
      await deps.audit.record(
        context,
        CampaignEmailSampleSent.entry(id, {
          after: {
            contentVersion: email.contentVersion,
            languages: Object.keys(email.texts).length,
          },
        }),
      );
      return ok({ id });
    },
  );
}

/** How many customers the emails around this one go to without a second person. Inside a unit. */
export async function unapprovedAround(
  deps: Pick<CampaignEmailDependencies, 'emails'>,
  context: CallContext,
  id: Id<'CampaignEmail'>,
  at: Temporal.Instant,
): Promise<number> {
  const window = { hours: APPROVAL_WINDOW_DAYS * 24 };
  const others = await deps.emails.unapprovedBetween(
    context.market,
    at.subtract(window),
    at.add(window),
  );
  return others.reduce((sum, one) => (one.id === id ? sum : sum + one.audience), 0);
}

/**
 * Schedules a tested draft, with the admin's fresh two-step code for exactly this version. More
 * recipients than one person may mail: it waits for a second admin instead.
 */
export async function scheduleCampaignEmail(
  deps: CampaignEmailDependencies,
  context: CallContext,
  input: EmailTargetInput & { readonly sendAt?: unknown },
): Promise<Result<CampaignEmailRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const target = emailTargetOf(input);
  if (!target.ok) return target;
  const { market } = context;
  const { id, version } = target.value;
  const first = await deps.unitOfWork.run<EmailWithSurroundings, MarketingFailure>(
    market,
    () => emailAt(deps, context, id, version),
    { readOnly: true },
  );
  if (!first.ok) return first;
  if (first.value.email.status !== 'DRAFT') return err(wrongState);
  const at = parseSendAt(input.sendAt, first.value.campaign, deps.clock.now());
  if (!at.ok) return invalid(at.error);
  const sendAt = at.value;
  // Notifications is asked before the write unit opens: a unit calls no other module.
  const readiness = await readinessOf(deps, context, first.value.email.channel, sendAt);
  if (readiness?.quiet === true) return invalid([{ path: 'sendAt', code: 'quiet-hours' }]);
  const emails = open.value.settings.campaignEmails;

  return deps.unitOfWork.run<CampaignEmailRecord, MarketingFailure>(market, async () => {
    const found = await emailAt(deps, context, id, version);
    if (!found.ok) return found;
    const { email, campaign, link } = found.value;
    const now = deps.clock.now();
    const blockers = blockersOf(email, {
      mode: modeOf(emails, email.channel),
      senderReady: readiness?.senderReady === true,
      campaign,
      link,
      now,
    });
    if (emails === null || email.count === null || blockers.length > 0) return notReady(blockers);
    const { audience } = email.count;
    const others = await unapprovedAround(deps, context, id, sendAt);
    const waits = needsApproval(audience, others, emails.approvalAbove);
    const spent = await spendProof(
      deps,
      context,
      MARKETING_CAMPAIGN_EMAIL_STEP_UP,
      emailProofSubject(email),
    );
    if (!spent.ok) return spent;
    const after: CampaignEmailRecord = {
      ...email,
      status: waits ? 'AWAITING_APPROVAL' : 'SCHEDULED',
      version: email.version + 1,
      sendAt,
      sendBy: waits ? null : sendByOf(sendAt, campaign),
      audienceLimit: waits
        ? null
        : audienceLimitOf(audience, { others, approvalAbove: emails.approvalAbove }),
      scheduledByAccountId: open.value.accountId,
      halt: null,
      // One that nobody approves ends with its campaign.
      nextWorkAt: waits ? campaign.endsAt : sendAt,
      updatedAt: now,
    };
    if (!(await deps.emails.update(market, after))) return err(changed);
    await deps.audit.record(
      context,
      CampaignEmailScheduled.entry(id, {
        after: {
          ...auditEmailOf(after),
          sendAt,
          stepUpSessionId: spent.value.sessionId,
          stepUpVerifiedAt: spent.value.verifiedAt,
        },
      }),
    );
    return ok(after);
  });
}

/** The second person's yes, with their own two-step code; everything is checked again. */
export async function approveCampaignEmail(
  deps: CampaignEmailDependencies,
  context: CallContext,
  input: EmailTargetInput,
): Promise<Result<CampaignEmailRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const target = emailTargetOf(input);
  if (!target.ok) return target;
  const { market } = context;
  const { id, version } = target.value;
  const { accountId, settings } = open.value;
  const now = deps.clock.now();
  const [mailReady, pushReady] = await Promise.all([
    readinessOf(deps, context, 'email', now),
    readinessOf(deps, context, 'push', now),
  ]);
  return deps.unitOfWork.run<CampaignEmailRecord, MarketingFailure>(market, async () => {
    const found = await emailAt(deps, context, id, version);
    if (!found.ok) return found;
    const { email, campaign, link } = found.value;
    if (email.status !== 'AWAITING_APPROVAL') return err(wrongState);
    if (!mayApprove(email, accountId)) return err({ code: 'marketing.second-person-needed' });
    const readiness = email.channel === 'push' ? pushReady : mailReady;
    const blockers = blockersOf(
      email,
      {
        mode: modeOf(settings.campaignEmails, email.channel),
        senderReady: readiness?.senderReady === true,
        campaign,
        link,
        now,
      },
      true,
    );
    if (email.count === null || email.sendAt === null || blockers.length > 0) {
      return notReady(blockers);
    }
    const spent = await spendProof(
      deps,
      context,
      MARKETING_CAMPAIGN_EMAIL_STEP_UP,
      emailProofSubject(email),
    );
    if (!spent.ok) return spent;
    const start = Temporal.Instant.compare(email.sendAt, now) > 0 ? email.sendAt : now;
    const after: CampaignEmailRecord = {
      ...email,
      status: email.startedAt === null ? 'SCHEDULED' : 'SENDING',
      version: email.version + 1,
      sendBy: sendByOf(start, campaign),
      audienceLimit: audienceLimitOf(email.count.audience, 'approved'),
      approvedByAccountId: accountId,
      halt: null,
      progressAt: email.startedAt === null ? null : now,
      nextWorkAt: start,
      updatedAt: now,
    };
    if (!(await deps.emails.update(market, after))) return err(changed);
    await deps.audit.record(
      context,
      CampaignEmailApproved.entry(id, {
        after: {
          ...auditEmailOf(after),
          stepUpSessionId: spent.value.sessionId,
          stepUpVerifiedAt: spent.value.verifiedAt,
        },
      }),
    );
    return ok(after);
  });
}

/** Takes an email that has not started back to a draft. */
export async function unscheduleCampaignEmail(
  deps: CampaignEmailDependencies,
  context: CallContext,
  input: EmailTargetInput,
): Promise<Result<CampaignEmailRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const target = emailTargetOf(input);
  if (!target.ok) return target;
  const { market } = context;
  return deps.unitOfWork.run<CampaignEmailRecord, MarketingFailure>(market, async () => {
    const found = await emailAt(deps, context, target.value.id, target.value.version);
    if (!found.ok) return found;
    const { email } = found.value;
    const waiting = email.status === 'SCHEDULED' || email.status === 'AWAITING_APPROVAL';
    if (!waiting || email.startedAt !== null) return err(wrongState);
    const after = backToDraft(email, deps.clock.now());
    if (!(await deps.emails.update(market, after))) return err(changed);
    await deps.audit.record(
      context,
      CampaignEmailUnscheduled.entry(email.id, {
        before: { status: auditEmailOf(email).status },
        after: { status: auditEmailOf(after).status },
      }),
    );
    return ok(after);
  });
}

/** An email that has not started, as a draft again; its count and sample stay as they are. */
export const backToDraft = (
  email: CampaignEmailRecord,
  now: Temporal.Instant,
): CampaignEmailRecord => ({
  ...email,
  status: 'DRAFT',
  version: email.version + 1,
  sendAt: null,
  sendBy: null,
  audienceLimit: null,
  scheduledByAccountId: null,
  approvedByAccountId: null,
  halt: null,
  nextWorkAt: null,
  updatedAt: now,
});

/** An email that ended; the job writes its final counts a little later. */
export const endedEmail = (
  email: CampaignEmailRecord,
  end: Pick<CampaignEmailRecord, 'status' | 'halt'>,
  now: Temporal.Instant,
): CampaignEmailRecord => ({
  ...email,
  ...end,
  version: email.version + 1,
  finishedAt: now,
  nextWorkAt: now.add({ minutes: SETTLE_MINUTES }),
  updatedAt: now,
});

/** Tries to stop over a job that changes the email at the same moment. */
const MAX_STOP_TRIES = 3;

/**
 * Stops an email for good: before it starts, while it waits or while it is being sent. The next
 * customer gets nothing. It asks for no version, so the button works whatever the page shows.
 */
export async function stopCampaignEmail(
  deps: CampaignEmailDependencies,
  context: CallContext,
  input: Pick<EmailTargetInput, 'emailId'>,
): Promise<Result<CampaignEmailRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const id = emailIdOf(input.emailId);
  if (!id.ok) return id;
  const { market } = context;
  for (let attempt = 1; ; attempt += 1) {
    const stopped = await deps.unitOfWork.run<CampaignEmailRecord, MarketingFailure>(
      market,
      async () => {
        const email = await deps.emails.find(market, id.value);
        if (email === null) return err(notFound);
        if (!['SCHEDULED', 'AWAITING_APPROVAL', 'SENDING'].includes(email.status)) {
          return err(wrongState);
        }
        const after = endedEmail(
          email,
          { status: 'STOPPED', halt: 'stopped-by-admin' },
          deps.clock.now(),
        );
        if (!(await deps.emails.update(market, after))) return err(changed);
        await deps.audit.record(
          context,
          CampaignEmailStopped.entry(email.id, {
            before: { status: auditEmailOf(email).status },
            after: { status: auditEmailOf(after).status },
          }),
        );
        return ok(after);
      },
    );
    if (stopped.ok || stopped.error.code !== 'marketing.changed' || attempt >= MAX_STOP_TRIES) {
      return stopped;
    }
  }
}
